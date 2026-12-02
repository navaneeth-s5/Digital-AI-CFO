"""Local-first LLM service prioritizing Ollama (Zero Paid API Mode) with deterministic fallback."""

from __future__ import annotations

import os
from typing import Any, Optional

import httpx

from config import (
    LLM_TIMEOUT_SECONDS,
    OLLAMA_BASE_URL,
    OLLAMA_PREFERRED_MODEL,
    PREFER_LOCAL_OLLAMA,
    is_live_llm_disabled,
)

PREFERRED_CHAT_MODELS: tuple[str, ...] = (
    OLLAMA_PREFERRED_MODEL,
    "qwen2.5:7b",
    "gemma3:4b",
    "ministral-3:8b",
    "phi4:14b",
    "gemma3:1b",
    "mistral-small3.2:24b",
)

# Runtime override flag configurable via governance endpoint if needed
_RUNTIME_USE_OLLAMA: bool = True


def set_llm_runtime_mode(use_local_ollama: bool) -> None:
    """Allow runtime toggling of local Ollama invocation."""
    global _RUNTIME_USE_OLLAMA
    _RUNTIME_USE_OLLAMA = use_local_ollama


def _is_embedding_model(name: str) -> bool:
    low = name.lower()
    return "embed" in low or "nomic" in low


def probe_ollama_status(timeout: float = 1.5) -> dict[str, Any]:
    """Check local Ollama availability and installed chat models via GET /api/tags."""
    base_url = os.environ.get("OLLAMA_BASE_URL", OLLAMA_BASE_URL).rstrip("/")
    pref_model = os.environ.get("OLLAMA_MODEL", OLLAMA_PREFERRED_MODEL)

    if is_live_llm_disabled() or not _RUNTIME_USE_OLLAMA:
        return {
            "mode": "LOCAL_OLLAMA",
            "base_url": base_url,
            "available": False,
            "active_model": None,
            "installed_models": [],
            "reason": "disabled_by_config",
        }

    try:
        resp = httpx.get(f"{base_url}/api/tags", timeout=timeout)
        resp.raise_for_status()
        data = resp.json()
        raw_models = [str(m.get("name")) for m in (data.get("models") or []) if m.get("name")]
        chat_models = [m for m in raw_models if not _is_embedding_model(m)]

        active_model: Optional[str] = None
        for cand in (pref_model, *PREFERRED_CHAT_MODELS):
            if cand in chat_models:
                active_model = cand
                break
        if active_model is None and chat_models:
            active_model = chat_models[0]

        return {
            "mode": "LOCAL_OLLAMA",
            "base_url": base_url,
            "available": active_model is not None,
            "active_model": active_model,
            "installed_models": raw_models,
        }
    except Exception:
        return {
            "mode": "LOCAL_OLLAMA",
            "base_url": base_url,
            "available": False,
            "active_model": None,
            "installed_models": [],
        }


def generate_grounded_completion(
    *,
    system_prompt: str,
    user_prompt: str,
    use_llm: bool = True,
    temperature: float = 0.2,
    max_tokens: int = 450,
) -> tuple[Optional[str], str]:
    """Query local Ollama (or optional Gemini override if explicitly enabled), returning (text_or_None, model_used).

    Returns (None, 'deterministic-cfo-engine') when disabled, offline, or timed out so callers
    seamlessly emit deterministic grounded synthesis with zero 500 errors.
    """
    if not use_llm or is_live_llm_disabled() or not _RUNTIME_USE_OLLAMA:
        return None, "deterministic-cfo-engine"

    prefer_ollama = os.environ.get("PREFER_LOCAL_OLLAMA", "true" if PREFER_LOCAL_OLLAMA else "false").lower() == "true"

    # 1. Primary: Local Free Ollama
    status = probe_ollama_status(timeout=1.5)
    if status.get("available") and status.get("active_model"):
        model_name = str(status["active_model"])
        base_url = str(status["base_url"])
        try:
            resp = httpx.post(
                f"{base_url}/api/chat",
                json={
                    "model": model_name,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    "stream": False,
                    "options": {
                        "temperature": temperature,
                        "num_predict": max_tokens,
                    },
                },
                timeout=LLM_TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            payload = resp.json()
            content = ((payload.get("message") or {}).get("content") or "").strip()
            if content:
                return content, f"ollama/{model_name}"
        except Exception:
            pass

    # 2. Optional Cloud Override (strictly disabled by default unless PREFER_LOCAL_OLLAMA != "true")
    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if gemini_key and not prefer_ollama:
        try:
            url = (
                "https://generativelanguage.googleapis.com/v1beta/models/"
                f"gemini-2.0-flash:generateContent?key={gemini_key}"
            )
            resp = httpx.post(
                url,
                json={
                    "contents": [
                        {"role": "user", "parts": [{"text": f"{system_prompt}\n\n{user_prompt}"}]}
                    ],
                    "generationConfig": {"temperature": temperature, "maxOutputTokens": max_tokens},
                },
                timeout=LLM_TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            data = resp.json()
            cands = data.get("candidates") or []
            if cands:
                parts = ((cands[0].get("content") or {}).get("parts") or [])
                txt = "".join(p.get("text", "") for p in parts).strip()
                if txt:
                    return txt, "gemini/gemini-2.0-flash"
        except Exception:
            pass

    return None, "deterministic-cfo-engine"
