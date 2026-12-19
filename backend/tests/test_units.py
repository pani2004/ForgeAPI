import importlib

import pytest
from pydantic import BaseModel

from app.agents.human_approval import parse_decision
from app.llm import gemini
from app.llm.gemini import LLMConfigError, LLMError, LLMPermanentError, invoke_structured

RECOMMENDED = {"framework": "FastAPI"}


@pytest.mark.parametrize("decision,expected_source", [
    ({"use_recommended": True}, "recommended"),
    ({}, "recommended"),
    ({"custom_stack": {"framework": "Express"}}, "custom"),
    ({"use_recommended": False, "custom_stack": {"framework": "Gin"}}, "custom"),
])
def test_parse_decision_valid(decision, expected_source):
    stack, source, error = parse_decision(decision, RECOMMENDED)
    assert stack and source == expected_source and not error


@pytest.mark.parametrize("decision", [
    None, "yes", ["x"],
    {"use_recommended": False},
    {"use_recommended": False, "custom_stack": None},
    {"use_recommended": False, "custom_stack": {}},
    {"use_recommended": False, "custom_stack": {"framework": "  "}},
    {"use_recommended": True, "custom_stack": {"framework": "Express"}},
])
def test_parse_decision_invalid(decision):
    stack, _, error = parse_decision(decision, RECOMMENDED)
    assert stack is None and error


class Out(BaseModel):
    value: int


class _FakeLLM:
    def __init__(self, result=None, exc=None):
        self.result, self.exc = result, exc

    def with_structured_output(self, schema):
        return self

    async def ainvoke(self, prompt):
        if self.exc:
            raise self.exc
        return self.result


class _ProviderError(Exception):
    def __init__(self, code):
        super().__init__(f"provider said {code}")
        self.code = code


@pytest.mark.parametrize("result,exc,error_type,retryable", [
    (None, None, LLMError, True),
    ({"value": "not-int"}, None, LLMError, True),
    (42, None, LLMError, True),
    (None, _ProviderError(429), LLMError, True),
    (None, _ProviderError(403), LLMPermanentError, False),
    (None, RuntimeError("network"), LLMError, True),
])
def test_invoke_structured_errors(monkeypatch, result, exc, error_type, retryable):
    import asyncio
    monkeypatch.setattr(gemini, "get_llm", lambda t=0.2: _FakeLLM(result, exc))
    with pytest.raises(error_type) as info:
        asyncio.run(invoke_structured(Out, "p"))
    assert info.value.retryable is retryable


def test_invoke_structured_accepts_dict_and_model(monkeypatch):
    import asyncio
    monkeypatch.setattr(gemini, "get_llm", lambda t=0.2: _FakeLLM({"value": 3}))
    assert asyncio.run(invoke_structured(Out, "p")).value == 3


def test_missing_api_key_is_config_error(monkeypatch):
    import asyncio
    gemini.get_llm.cache_clear()
    monkeypatch.setattr(gemini, "GOOGLE_API_KEY", None)
    with pytest.raises(LLMConfigError) as info:
        asyncio.run(invoke_structured(Out, "p"))
    assert info.value.retryable is False
    gemini.get_llm.cache_clear()


@pytest.mark.parametrize("env,message", [
    ({"MAX_REVIEW_ITERATIONS": "abc"}, "MAX_REVIEW_ITERATIONS must be an integer"),
    ({"MAX_REVIEW_ITERATIONS": "0"}, "MAX_REVIEW_ITERATIONS must be >= 1"),
    ({"LLM_TIMEOUT_SECONDS": "-1"}, "LLM_TIMEOUT_SECONDS must be >= 1.0"),
    ({"AUTH_DISABLED": "maybe"}, "AUTH_DISABLED must be true/false"),
    ({"API_KEYS": "short"}, "at least 16 characters"),
    ({"MAX_CONCURRENT_RUNS": "50"}, "MAX_CONCURRENT_RUNS must be at most"),
])
def test_config_validation(monkeypatch, env, message):
    import app.config as config
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    # reload() redefines ConfigError, so match its stable base class.
    with pytest.raises(RuntimeError, match=message):
        importlib.reload(config)
    monkeypatch.undo()
    importlib.reload(config)


def test_database_url_is_encoded(monkeypatch):
    import app.config as config
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("POSTGRES_PASSWORD", "p@ss:w/rd#%")
    reloaded = importlib.reload(config)
    assert "p%40ss%3Aw%2Frd%23%25@" in reloaded.DATABASE_URL
    monkeypatch.undo()
    importlib.reload(config)


def test_whitespace_api_key_is_unset(monkeypatch):
    import app.config as config
    monkeypatch.setenv("GOOGLE_API_KEY", "   ")
    assert importlib.reload(config).GOOGLE_API_KEY is None
    monkeypatch.undo()
    importlib.reload(config)
