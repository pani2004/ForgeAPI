"""Environment configuration. Invalid values fail at import with a message naming the variable."""

import math
import os
from urllib.parse import quote

from dotenv import load_dotenv

load_dotenv()


class ConfigError(RuntimeError):
    pass


def _str(name: str, default: str = "") -> str:
    return (os.getenv(name) or "").strip() or default


def _int(name: str, default: int, minimum: int = 1, maximum: int | None = None) -> int:
    raw = _str(name)
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ConfigError(f"{name} must be an integer, got {raw!r}") from None
    if value < minimum or (maximum is not None and value > maximum):
        bounds = f">= {minimum}" + (f" and <= {maximum}" if maximum is not None else "")
        raise ConfigError(f"{name} must be {bounds}, got {value}")
    return value


def _float(name: str, default: float, minimum: float, maximum: float | None = None) -> float:
    raw = _str(name)
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        raise ConfigError(f"{name} must be a number, got {raw!r}") from None
    if not math.isfinite(value):
        raise ConfigError(f"{name} must be a finite number, got {raw!r}")
    if value < minimum or (maximum is not None and value > maximum):
        bounds = f">= {minimum}" + (f" and <= {maximum}" if maximum is not None else "")
        raise ConfigError(f"{name} must be {bounds}, got {value}")
    return value


def _bool(name: str, default: bool = False) -> bool:
    raw = _str(name).lower()
    if not raw:
        return default
    if raw in {"1", "true", "yes", "on"}:
        return True
    if raw in {"0", "false", "no", "off"}:
        return False
    raise ConfigError(f"{name} must be true/false, got {raw!r}")


def _list(name: str, default: str = "") -> list[str]:
    """Comma-separated list. Set-but-empty means an empty list; only an unset variable uses the default."""
    raw = os.getenv(name)
    return [item.strip() for item in (default if raw is None else raw).split(",") if item.strip()]


# ── LLM ───────────────────────────────────────────────────────────────────────
GOOGLE_API_KEY: str | None = _str("GOOGLE_API_KEY") or None
MODEL_NAME = _str("MODEL_NAME", "gemini-3.5-flash")
LLM_MAX_RETRIES = _int("LLM_MAX_RETRIES", 3, minimum=0, maximum=10)
LLM_TIMEOUT_SECONDS = _float("LLM_TIMEOUT_SECONDS", 180.0, minimum=1.0, maximum=3600.0)

# ── Generation limits ─────────────────────────────────────────────────────────
GENERATED_PROJECTS_DIR = _str("GENERATED_PROJECTS_DIR", "generated_projects")
MAX_REVIEW_ITERATIONS = _int("MAX_REVIEW_ITERATIONS", 3, maximum=10)
MAX_PLAN_STEPS = _int("MAX_PLAN_STEPS", 15, maximum=50)
MAX_FILES_PER_STEP = _int("MAX_FILES_PER_STEP", 40, maximum=500)
MAX_FILES = _int("MAX_FILES", 200, maximum=5000)
MAX_FILE_CHARS = _int("MAX_FILE_CHARS", 100_000, minimum=1000)
MAX_PROJECT_CHARS = _int("MAX_PROJECT_CHARS", 1_500_000, minimum=10_000)
# Upper bound on file content (in characters) sent to the generator / reviewer per call.
MAX_CONTEXT_CHARS = _int("MAX_CONTEXT_CHARS", 200_000, minimum=10_000)
MAX_PROMPT_CHARS = _int("MAX_PROMPT_CHARS", 20_000, minimum=100)
# Review batches of one run sent to the LLM at the same time.
REVIEW_CONCURRENCY = _int("REVIEW_CONCURRENCY", 3, maximum=20)

if MAX_CONTEXT_CHARS < MAX_FILE_CHARS + 5_000:
    raise ConfigError("MAX_CONTEXT_CHARS must exceed MAX_FILE_CHARS by at least 5000 so any single file fits in a review")

# LangGraph super-step limit per invocation: requirement, clarification, approval, planner,
# one step per plan step, then a fix + review pair per review iteration, plus headroom.
GRAPH_RECURSION_LIMIT = _int(
    "GRAPH_RECURSION_LIMIT",
    4 + MAX_PLAN_STEPS + 2 * MAX_REVIEW_ITERATIONS + 10,
)

# ── Database ──────────────────────────────────────────────────────────────────
def _database_url() -> str:
    explicit = _str("DATABASE_URL")
    if explicit:
        return explicit
    user = quote(_str("POSTGRES_USER", "postgres"), safe="")
    password = quote(_str("POSTGRES_PASSWORD", "postgres"), safe="")
    host = _str("POSTGRES_HOST", "localhost")
    port = _int("POSTGRES_PORT", 5432, maximum=65535)
    db = quote(_str("POSTGRES_DB", "langgraph_memory"), safe="")
    return f"postgresql://{user}:{password}@{host}:{port}/{db}"


DATABASE_URL = _database_url()
DB_POOL_MAX_SIZE = _int("DB_POOL_MAX_SIZE", 10, minimum=4, maximum=200)
# Each running workflow holds one pool connection for its thread lock for the whole run and
# needs another for its checkpoint writes; two more are kept for polling, /ready and deletes.
MAX_CONCURRENT_RUNS = _int("MAX_CONCURRENT_RUNS", 4, maximum=100)
if 2 * MAX_CONCURRENT_RUNS + 2 > DB_POOL_MAX_SIZE:
    raise ConfigError(
        f"MAX_CONCURRENT_RUNS must be at most (DB_POOL_MAX_SIZE - 2) / 2 = {(DB_POOL_MAX_SIZE - 2) // 2}: "
        "each run needs two pool connections and two are kept for other requests"
    )

# ── HTTP / security ───────────────────────────────────────────────────────────
# Unset: local dev origins. Set to "" to allow no browser origins (same-origin or proxy only).
CORS_ORIGINS: list[str] = _list("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173")
API_KEYS: list[str] = _list("API_KEYS")
AUTH_DISABLED = _bool("AUTH_DISABLED", False)
# New runs (POST /api/start) allowed per API key per hour; approving or resuming a run is free.
RATE_LIMIT_RUNS_PER_HOUR = _int("RATE_LIMIT_RUNS_PER_HOUR", 30, maximum=100_000)

if any(len(k) < 16 for k in API_KEYS):
    raise ConfigError("Each API_KEYS entry must be at least 16 characters")

LOG_LEVEL = _str("LOG_LEVEL", "INFO").upper()
if LOG_LEVEL not in {"CRITICAL", "ERROR", "WARNING", "INFO", "DEBUG"}:
    raise ConfigError(f"LOG_LEVEL must be one of DEBUG, INFO, WARNING, ERROR, CRITICAL; got {LOG_LEVEL!r}")
