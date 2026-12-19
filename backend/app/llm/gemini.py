import logging
from functools import lru_cache
from typing import TypeVar

from langchain_google_genai import ChatGoogleGenerativeAI
from pydantic import BaseModel, ValidationError

from app.config import GOOGLE_API_KEY, LLM_MAX_RETRIES, LLM_TIMEOUT_SECONDS, MODEL_NAME

T = TypeVar("T", bound=BaseModel)
logger = logging.getLogger("forgeapi.llm")

# Provider status codes that will not succeed on retry (bad request, auth, not found).
_PERMANENT_STATUS = {400, 401, 403, 404}


class LLMError(RuntimeError):
    """The LLM call failed or returned unusable output. `str(exc)` is for logs, not clients."""

    retryable = True


class LLMConfigError(LLMError):
    """The server is not configured to call the LLM; retrying will not help."""

    retryable = False


class LLMPermanentError(LLMError):
    retryable = False


@lru_cache(maxsize=8)
def get_llm(temperature: float = 0.2) -> ChatGoogleGenerativeAI:
    if not GOOGLE_API_KEY:
        raise LLMConfigError("GOOGLE_API_KEY is not set")

    return ChatGoogleGenerativeAI(
        model=MODEL_NAME,
        google_api_key=GOOGLE_API_KEY,
        temperature=temperature,
        max_retries=LLM_MAX_RETRIES,
        timeout=LLM_TIMEOUT_SECONDS,
    )


# gRPC status names -> the HTTP status Google's REST API would use for them.
_GRPC_TO_HTTP = {
    "INVALID_ARGUMENT": 400, "FAILED_PRECONDITION": 400, "OUT_OF_RANGE": 400,
    "UNAUTHENTICATED": 401, "PERMISSION_DENIED": 403, "NOT_FOUND": 404,
    "RESOURCE_EXHAUSTED": 429, "UNAVAILABLE": 503, "DEADLINE_EXCEEDED": 504, "INTERNAL": 500,
}


def _as_http_status(value: object) -> int | None:
    """Accept an int status, a numeric string, or a gRPC StatusCode enum / name; ignore bools."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value if 100 <= value <= 599 else None
    if isinstance(value, str):
        text = value.strip()
        if text.isdigit():
            return _as_http_status(int(text))
        return _GRPC_TO_HTTP.get(text.upper().split(".")[-1])
    name = getattr(value, "name", None)  # grpc.StatusCode and similar enums
    if isinstance(name, str):
        return _GRPC_TO_HTTP.get(name.upper())
    return None


def _status_code(exc: BaseException) -> int | None:
    seen: set[int] = set()
    current: BaseException | None = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        for attr in ("code", "status_code", "status"):
            code = _as_http_status(getattr(current, attr, None))
            if code is not None:
                return code
        current = current.__cause__ or current.__context__
    return None


async def invoke_structured(schema: type[T], prompt: str, temperature: float = 0.2) -> T:
    """Call the LLM and parse its reply into `schema`; every failure becomes an LLMError."""
    name = schema.__name__
    try:
        llm = get_llm(temperature).with_structured_output(schema)
        result = await llm.ainvoke(prompt)

        if isinstance(result, schema):
            return result
        if result is None:
            raise LLMError(f"LLM returned no parseable {name} output")
        if isinstance(result, dict):
            return schema.model_validate(result)
        if isinstance(result, BaseModel):
            return schema.model_validate(result.model_dump())
        raise LLMError(f"LLM returned unexpected {type(result).__name__} for {name}")
    except LLMError:
        raise
    except ValidationError as exc:
        raise LLMError(f"{name} output failed validation: {exc.error_count()} error(s)") from exc
    except Exception as exc:  # network, quota, provider-side parse errors
        status = _status_code(exc)
        error_cls = LLMPermanentError if status in _PERMANENT_STATUS else LLMError
        raise error_cls(f"{name} call failed (status={status}): {type(exc).__name__}: {exc}") from exc
