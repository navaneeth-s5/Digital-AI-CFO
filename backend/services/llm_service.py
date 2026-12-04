"""Gemini API LLM service with deterministic financial fallback."""

from __future__ import annotations

import os
from typing import Any, Optional

import httpx

from config import (
    GEMINI_API_KEY,
    GEMINI_MODEL,
    LLM_TIMEOUT_SECONDS,
    is_live_llm_disabled,
)

# Runtime override flag configurable via governance endpoint if needed
_RUNTIME_USE_LLM: bool = True


def set_llm_runtime_mode(use_llm: bool) -> None:
    """Allow runtime toggling of Gemini API invocation."""
    global _RUNTIME_USE_LLM
    _RUNTIME_USE_LLM = use_llm


def probe_ollama_status(timeout: float = 1.5) -> dict[str, Any]:
    """Return Gemini API availability and active model (keeps HealthResponse schema)."""
    api_key = os.environ.get("GEMINI_API_KEY", GEMINI_API_KEY).strip()
    model = os.environ.get("GEMINI_MODEL", GEMINI_MODEL).strip() or "gemini-2.5-flash"

    if is_live_llm_disabled() or not _RUNTIME_USE_LLM:
        return {
            "mode": "GEMINI_API",
            "base_url": "https://generativelanguage.googleapis.com",
            "available": False,
            "active_model": None,
            "installed_models": [],
            "reason": "disabled_by_config",
        }

    return {
        "mode": "GEMINI_API",
        "base_url": "https://generativelanguage.googleapis.com",
        "available": bool(api_key),
        "active_model": model if api_key else None,
        "installed_models": [model] if api_key else [],
    }


def generate_grounded_completion(
    *,
    system_prompt: str,
    user_prompt: str,
    use_llm: bool = True,
    temperature: float = 0.2,
    max_tokens: int = 450,
) -> tuple[Optional[str], str]:
    """Query Google Gemini REST API, returning (text_or_None, model_used).

    Returns (None, 'deterministic-cfo-engine') when disabled, unconfigured, or timed out
    so callers seamlessly emit deterministic grounded synthesis with zero 500 errors.
    """
    if not use_llm or is_live_llm_disabled() or not _RUNTIME_USE_LLM:
        return None, "deterministic-cfo-engine"

    api_key = os.environ.get("GEMINI_API_KEY", GEMINI_API_KEY).strip()
    model = os.environ.get("GEMINI_MODEL", GEMINI_MODEL).strip() or "gemini-2.5-flash"
    if not api_key:
        return None, "deterministic-cfo-engine"

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_tokens,
        },
    }
    try:
        resp = httpx.post(url, json=payload, timeout=LLM_TIMEOUT_SECONDS)
        resp.raise_for_status()
        data = resp.json()
        candidates = data.get("candidates") or []
        if candidates:
            parts = (candidates[0].get("content") or {}).get("parts") or []
            text = "".join(str(p.get("text") or "") for p in parts).strip()
            if text:
                return text, f"gemini/{model}"
    except Exception:
        pass

    return None, "deterministic-cfo-engine"
