"""Central configuration for SME Digital CFO backend."""

from __future__ import annotations

import os
from pathlib import Path

BASE_DIR: Path = Path(__file__).resolve().parent
PROJECT_ROOT: Path = BASE_DIR.parent

DEFAULT_DB_PATH: Path = BASE_DIR / "sme_cfo.db"
SAMPLE_INVOICES_DIR: Path = Path(
    os.environ.get("SME_CFO_SAMPLE_INVOICES_DIR", str(PROJECT_ROOT / "sample_data" / "client_invoices"))
)
UPLOADED_INVOICES_DIR: Path = Path(
    os.environ.get("SME_CFO_UPLOADED_INVOICES_DIR", str(BASE_DIR / "uploads" / "invoices"))
)

SUPPORTED_CURRENCIES: tuple[str, ...] = ("USD", "EUR", "GBP", "SGD", "HKD", "THB", "PHP", "INR")
FOREIGN_CURRENCIES: tuple[str, ...] = ("USD", "EUR", "GBP", "SGD", "HKD", "THB", "PHP")

# Frankfurter ECB FX Feed & Cache Policy
FRANKFURTER_BASE_URL: str = os.environ.get("SME_CFO_FRANKFURTER_URL", "https://api.frankfurter.dev/v1")
FRANKFURTER_TIMEOUT_SECONDS: float = 4.0
FX_CACHE_TTL_HOURS: int = 4
FX_CACHE_MIN_POINTS: int = 55
FX_HISTORY_LOOKBACK_DAYS: int = 90

# Calibrated spot benchmarks to INR (used for offline fallback & initial seed valuations)
FALLBACK_FX_RATES_TO_INR: dict[str, float] = {
    "USD": 92.50,
    "EUR": 100.89,
    "GBP": 120.76,
    "SGD": 71.63,
    "HKD": 11.80,
    "THB": 2.73,
    "PHP": 1.45,
    "INR": 1.0,
}

# Default tenant & governance context for factory-clean production mode
DEFAULT_CLIENT_ID: str = ""
DEFAULT_ACTOR_ROLE: str = "MSME_OWNER"
DEFAULT_ACTOR_ID: str = "usr_owner"
DEFAULT_RM_ID: str = "rm_officer"
DEFAULT_RM_NAME: str = "Relationship Manager"

# OCR settings
OCR_RENDER_SCALE: float = 2.0
OCR_MIN_EMBEDDED_CHARS: int = 80
OCR_FALLBACK_MIN_TOKENS: int = 10
OCR_FALLBACK_MIN_CONFIDENCE: float = 0.55

# Gemini API LLM settings (with deterministic fallback)
GEMINI_API_KEY: str = os.environ.get("GEMINI_API_KEY", "")
GEMINI_MODEL: str = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")
OLLAMA_BASE_URL: str = os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
OLLAMA_PREFERRED_MODEL: str = os.environ.get("OLLAMA_MODEL", "qwen2.5:7b")
PREFER_LOCAL_OLLAMA: bool = os.environ.get("PREFER_LOCAL_OLLAMA", "false").lower() == "true"
LLM_TIMEOUT_SECONDS: float = float(os.environ.get("SME_CFO_LLM_TIMEOUT", "15.0"))


def is_live_llm_disabled() -> bool:
    """Return True when live LLM calls are explicitly disabled (e.g. unit tests)."""
    return os.environ.get("SME_CFO_DISABLE_LIVE_LLM", "").strip().lower() in ("1", "true", "yes")


def get_db_path() -> Path:
    """Resolve the active SQLite database path, honoring SME_CFO_DB_PATH dynamically."""
    env_val = os.environ.get("SME_CFO_DB_PATH")
    if env_val:
        return Path(env_val)
    return DEFAULT_DB_PATH
