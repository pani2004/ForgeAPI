"""Regression tests for the second audit: planner collisions, paths, context budgets, config, API."""

import asyncio
import importlib

import pytest

from app.agents.planner import PlanStepModel, clean_plan
from app.agents.review import _gather_all_or_cancel, _missing_planned_files, _path_listing
from app.llm.gemini import _as_http_status
from app.security import run_limiter
from app.utils.context import batch_files, render_files
from app.utils.file_writer import get_project_dir
from app.utils.paths import UnsafePathError, normalize_relative_path


def _step(title, files):
    return PlanStepModel(step_number=1, title=title, description="d", files=files)


# ── planner ──────────────────────────────────────────────────────────────────
def test_case_variant_in_later_step_reuses_first_spelling():
    steps, dropped, _ = clean_plan([_step("a", ["App/main.py"]), _step("b", ["app/main.py", "app/x.py"])])
    assert steps[1]["files"] == ["App/main.py", "app/x.py"]
    assert not dropped


def test_file_folder_clash_across_steps_is_dropped():
    steps, dropped, _ = clean_plan([_step("a", ["app/db"]), _step("b", ["app/db/session.py", "app/y.py"])])
    assert steps[1]["files"] == ["app/y.py"] and dropped == ["app/db/session.py"]
    steps, dropped, _ = clean_plan([_step("a", ["app/db/session.py"]), _step("b", ["app/db", "z.py"])])
    assert steps[1]["files"] == ["z.py"] and dropped == ["app/db"]


def test_empty_steps_are_removed_and_renumbered():
    steps, dropped, notes = clean_plan([_step("bad", ["../etc/passwd"]), _step("ok", ["a.py"])])
    assert [s["step_number"] for s in steps] == [1] and steps[0]["title"] == "ok"
    assert dropped == ["../etc/passwd"] and any("Skipped step 'bad'" in n for n in notes)


def test_truncation_is_reported(monkeypatch):
    import app.agents.planner as planner
    monkeypatch.setattr(planner, "MAX_FILES_PER_STEP", 2)
    steps, _, notes = planner.clean_plan([_step("big", ["a.py", "b.py", "c.py"])])
    assert steps[0]["files"] == ["a.py", "b.py"] and any("kept the first 2" in n for n in notes)


def test_missing_planned_files_is_case_insensitive():
    plan = [{"step_number": 1, "title": "t", "files": ["app/main.py"]}]
    assert _missing_planned_files(plan, {"App/main.py": "x"}) == []


# ── paths ────────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("raw", [
    "app/main.py\n", "app/\tmain.py", "app/ma\u0085in.py", "app/\u202eyp.exe", "app/a\u200bb.py",
    "a/\u2028b.py", ".husky/pre-commit", "x/.gitmodules", "a/" + "\u00e9" * 61 + ".py",
])
def test_unsafe_paths_rejected(raw):
    with pytest.raises(UnsafePathError):
        normalize_relative_path(raw)


def test_spaces_still_trimmed_and_unicode_names_allowed():
    assert normalize_relative_path("  app/caf\u00e9.py ") == "app/caf\u00e9.py"


def test_dir_name_rejects_trailing_newline(tmp_path, monkeypatch):
    import app.utils.file_writer as fw
    monkeypatch.setattr(fw, "GENERATED_PROJECTS_DIR", str(tmp_path))
    with pytest.raises(ValueError):
        get_project_dir("proj-abc\n", create=False)


# ── context budgets ──────────────────────────────────────────────────────────
def test_render_files_never_exceeds_budget():
    files = {f"src/very/long/directory/name/module_{i:04d}.py": "x" * 50 for i in range(400)}
    first = next(iter(files))
    files[first] = "y" * 50_000
    for budget in (3_000, 8_000, 20_000):
        out = render_files(files, budget, "b" * 16, priority=[first])
        assert len(out.text) <= budget, (budget, len(out.text))


def test_batch_files_truncates_a_file_bigger_than_a_batch():
    batches = batch_files({"big.py": "z" * 10_000, "s.py": "ok"}, 3_000, "b" * 16)
    assert all(sum(len(c) for c in b.values()) <= 3_000 for b in batches)
    assert "TRUNCATED for review" in batches[0]["big.py"]


def test_path_listing_is_capped():
    text = _path_listing([f"f{i}.py" for i in range(1000)], 500)
    assert len(text) <= 500 and "more files" in text


def test_first_failing_batch_cancels_the_rest():
    cancelled = []

    async def slow():
        try:
            await asyncio.sleep(5)
        except asyncio.CancelledError:
            cancelled.append(True)
            raise

    async def boom():
        raise RuntimeError("x")

    with pytest.raises(RuntimeError):
        asyncio.run(_gather_all_or_cancel([slow(), boom(), slow()]))
    assert len(cancelled) == 2


# ── LLM status parsing ───────────────────────────────────────────────────────
class _Code:
    name = "PERMISSION_DENIED"


@pytest.mark.parametrize("value,expected", [
    (True, None), (403, 403), ("404", 404), ("INVALID_ARGUMENT", 400),
    ("StatusCode.UNAUTHENTICATED", 401), (_Code(), 403), (7, None),
])
def test_status_parsing(value, expected):
    assert _as_http_status(value) == expected


# ── config ───────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("env,message", [
    ({"LLM_TIMEOUT_SECONDS": "nan"}, "finite"),
    ({"LLM_TIMEOUT_SECONDS": "inf"}, "finite"),
    ({"LOG_LEVEL": "BOGUS"}, "LOG_LEVEL must be one of"),
    ({"DB_POOL_MAX_SIZE": "3"}, "DB_POOL_MAX_SIZE must be >= 4"),
    ({"DB_POOL_MAX_SIZE": "6", "MAX_CONCURRENT_RUNS": "3"}, "MAX_CONCURRENT_RUNS must be at most"),
])
def test_config_rejects(monkeypatch, env, message):
    import app.config as config
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    with pytest.raises(RuntimeError, match=message):
        importlib.reload(config)
    monkeypatch.undo()
    importlib.reload(config)


def test_empty_cors_origins_means_none(monkeypatch):
    import app.config as config
    monkeypatch.setenv("CORS_ORIGINS", "")
    importlib.reload(config)
    try:
        assert config.CORS_ORIGINS == []
    finally:
        monkeypatch.undo()
        importlib.reload(config)


# ── API ──────────────────────────────────────────────────────────────────────
def test_state_without_files_carries_revision(client):
    tid = client.post("/api/start", json={"prompt": "Build a blog API"}).json()["thread_id"]
    full = client.get(f"/api/state/{tid}").json()
    slim = client.get(f"/api/state/{tid}?include_files=false").json()
    assert full["values"]["generated_files"] and slim["values"]["generated_files"] == {}
    assert slim["files_revision"] == full["files_revision"] != ""
    assert slim["file_count"] == len(full["values"]["generated_files"])


def test_approving_a_run_does_not_use_quota(client, fake_llm, monkeypatch):
    monkeypatch.setattr(run_limiter, "limit", 1)
    fake_llm.needs_clarification = True
    tid = client.post("/api/start", json={"prompt": "x"}).json()["thread_id"]
    res = client.post("/api/clarify", json={"thread_id": tid, "use_recommended": True})
    assert res.status_code == 200, res.text
    assert client.post("/api/start", json={"prompt": "y"}).status_code == 429


def test_delete_keeps_run_when_files_cannot_be_removed(client, monkeypatch):
    import app.main as main
    tid = client.post("/api/start", json={"prompt": "Build a blog API"}).json()["thread_id"]

    def fail(_):
        raise PermissionError("locked")

    monkeypatch.setattr(main, "delete_project_dir", fail)
    res = client.delete(f"/api/projects/{tid}")
    assert res.status_code == 500 and "kept" in res.json()["detail"]
    assert client.get(f"/api/state/{tid}").status_code == 200
