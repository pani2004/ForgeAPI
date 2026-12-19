import json
import os
import re

os.environ.setdefault("GOOGLE_API_KEY", "test-key")
os.environ["API_KEYS"] = "test-key-aaaaaaaaaaaa,test-key-bbbbbbbbbbbb"
os.environ.pop("AUTH_DISABLED", None)

import pytest
from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver

from app import main
from app.agents import clarification, generator, planner, requirement, review
from app.graph import workflow as wf
from app.llm.gemini import LLMError
from app.security import run_limiter
from app.utils import file_writer

KEY_A = "test-key-aaaaaaaaaaaa"
KEY_B = "test-key-bbbbbbbbbbbb"


class FakeLLM:
    """Scripted stand-in for invoke_structured, keyed on the requested output schema."""

    def __init__(self):
        self.needs_clarification = False
        self.plan_steps = 3
        self.plan_files: list[list[str]] | None = None   # override per-step file lists
        self.review_results: list[bool] = [True]          # consumed in order; last value repeats
        self.review_issues: list[dict] | None = None      # override issues when review fails
        self.extra_files: dict[str, str] = {}             # added to the first generator response
        self.fail_next: set[str] = set()                  # schema names that raise once
        self.calls: list[tuple[str, str]] = []

    async def __call__(self, schema, prompt, temperature=0.2):
        name = schema.__name__
        self.calls.append((name, prompt))
        if name in self.fail_next:
            self.fail_next.discard(name)
            raise LLMError(f"simulated {name} failure")
        return getattr(self, f"_{name}")(schema, prompt)

    def prompts(self, name):
        return [p for n, p in self.calls if n == name]

    def _RequirementOutput(self, schema, prompt):
        return schema(
            project_type="blog", needs_crud=True, needs_auth=False, needs_payment=False,
            missing_info=[], summary="A blog API", needs_clarification=self.needs_clarification,
        )

    def _StackRecommendation(self, schema, prompt):
        return schema(
            framework="FastAPI", database="PostgreSQL", orm="SQLAlchemy",
            auth="JWT", docker=True, questions=["Which DB?"],
        )

    def _PlannerOutput(self, schema, prompt):
        files = self.plan_files or [[f"app/step{i + 1}.py"] for i in range(self.plan_steps)]
        return schema.model_validate({
            "project_name": "../Blog API!!",
            "plan": [
                {"step_number": i + 1, "title": f"Step {i + 1}", "description": "d", "files": f}
                for i, f in enumerate(files)
            ],
        })

    def _GeneratedStepOutput(self, schema, prompt):
        step = json.loads(re.search(r"Current task:\n<<<CURRENT_TASK \w+>>>\n(\{.*?\n\})", prompt, re.S).group(1))
        tag = "fixed" if step["step_number"] == 0 else "v1"
        files = [{"path": f, "content": f"# {f} {tag}\n"} for f in step["files"]]
        if self.extra_files:
            files += [{"path": p, "content": c} for p, c in self.extra_files.items()]
            self.extra_files = {}
        return schema.model_validate({"files": files})

    def _ReviewOutput(self, schema, prompt):
        passed = self.review_results.pop(0) if len(self.review_results) > 1 else self.review_results[0]
        issues = [] if passed else (self.review_issues if self.review_issues is not None else [
            {"severity": "high", "file": "app/step1.py", "issue": "bug", "suggestion": "fix"}
        ])
        return schema.model_validate({"passed": passed, "issues": issues, "summary": "ok" if passed else "bad"})


@pytest.fixture
def fake_llm(monkeypatch):
    fake = FakeLLM()
    for module in (requirement, clarification, planner, generator, review):
        monkeypatch.setattr(module, "invoke_structured", fake)
    return fake


@pytest.fixture
def out_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(file_writer, "GENERATED_PROJECTS_DIR", str(tmp_path))
    return tmp_path


@pytest.fixture
def anon_client(fake_llm, out_dir, monkeypatch):
    """Client with no API key header."""
    async def _noop():
        return None

    monkeypatch.setattr(main, "init_checkpointer", _noop)
    monkeypatch.setattr(main, "close_checkpointer", _noop)
    saver = InMemorySaver()
    monkeypatch.setattr(wf, "get_checkpointer", lambda: saver)
    run_limiter.reset()
    with TestClient(main.app) as c:
        yield c
    run_limiter.reset()


@pytest.fixture
def client(anon_client):
    anon_client.headers["X-API-Key"] = KEY_A
    return anon_client
