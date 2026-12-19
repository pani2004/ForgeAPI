"""API-key authentication, thread ownership, and per-key rate limiting."""

import hashlib
import hmac
import time
from collections import deque

from fastapi import HTTPException, Security
from fastapi.security import APIKeyHeader

from app.config import API_KEYS, AUTH_DISABLED, RATE_LIMIT_RUNS_PER_HOUR

ANONYMOUS = "anonymous"
_api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


def owner_id(api_key: str) -> str:
    """Stable, non-reversible identifier stored with each thread."""
    return "key:" + hashlib.sha256(api_key.encode()).hexdigest()[:16]


async def require_caller(api_key: str | None = Security(_api_key_header)) -> str:
    if AUTH_DISABLED:
        return ANONYMOUS
    if api_key:
        for valid in API_KEYS:
            if hmac.compare_digest(valid.encode(), api_key.encode()):
                return owner_id(valid)
    raise HTTPException(
        status_code=401,
        detail="Missing or invalid API key",
        headers={"WWW-Authenticate": "ApiKey"},
    )


class RateLimiter:
    """Sliding one-hour window per caller. Per process: with N workers the effective limit is N×."""

    def __init__(self, limit: int, window_seconds: float = 3600.0):
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = {}

    def check(self, caller: str) -> None:
        now = time.monotonic()
        hits = self._hits.setdefault(caller, deque())
        while hits and now - hits[0] > self.window:
            hits.popleft()
        if len(hits) >= self.limit:
            retry_after = int(self.window - (now - hits[0])) + 1
            raise HTTPException(
                status_code=429,
                detail="Rate limit exceeded for workflow runs",
                headers={"Retry-After": str(retry_after)},
            )
        hits.append(now)
        # Drop idle callers so the map doesn't grow without bound.
        if len(self._hits) > 10_000:
            for key in [k for k, v in self._hits.items() if not v or now - v[-1] > self.window]:
                del self._hits[key]

    def reset(self) -> None:
        self._hits.clear()


run_limiter = RateLimiter(RATE_LIMIT_RUNS_PER_HOUR)
