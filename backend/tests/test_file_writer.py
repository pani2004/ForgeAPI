import pytest

from app.utils.context import batch_files, render_files
from app.utils.file_writer import (
    get_project_dir,
    project_dir_name,
    slugify_project_name,
    write_generated_files,
)
from app.utils.paths import UnsafePathError, normalize_relative_path
from app.utils.project_files import apply_changes


@pytest.mark.parametrize("name,expected", [
    ("My Blog API", "my-blog-api"),
    ("../../etc", "etc"),
    ("..", "generated-api"),
    ("", "generated-api"),
    (None, "generated-api"),
])
def test_slugify(name, expected):
    assert slugify_project_name(name) == expected


def test_thread_suffix_survives_long_names(out_dir):
    long_name = "x" * 200
    a = project_dir_name(long_name, "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa")
    b = project_dir_name(long_name, "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb")
    assert a != b and a.endswith("-aaaaaaaaaaaa")
    assert get_project_dir(a).name == a  # not re-slugged / truncated


@pytest.mark.parametrize("raw,expected", [
    ("app/main.py", "app/main.py"),
    ("./app//main.py", "app/main.py"),
    ("app\\core\\config.py", "app/core/config.py"),
    (" app/main.py ", "app/main.py"),
    (".env.example", ".env.example"),
    (".github/workflows/ci.yml", ".github/workflows/ci.yml"),
])
def test_normalize_accepts(raw, expected):
    assert normalize_relative_path(raw) == expected


@pytest.mark.parametrize("bad", [
    "", "   ", ".", "./", "../x.py", "a/../../x", "a/../b.py", "/etc/passwd", "\\\\server\\share",
    "C:/Windows/x", "C:x", "file.txt:stream", "app/dir/", "a/\x00b", "a\nb",
    "CON", "nul.txt", "app/COM1.py", "LPT9", "a/b. ", "a/b.", "a/ b/c", "a?b", "a*b",
    ".git/hooks/pre-commit", "x/.git/config", ".vscode/tasks.json", ".idea/x", ".devcontainer/devcontainer.json",
    "../_probe/x.py", "a" * 300, None, 5,
])
def test_normalize_rejects(bad):
    with pytest.raises(UnsafePathError):
        normalize_relative_path(bad)


def test_apply_changes_collisions_and_conflicts():
    existing = {"app/config.py": "x", "app/models/user.py": "u", "old.py": "o"}
    result = apply_changes(existing, [
        ("app\\main.py", "a"),
        ("./app/main.py", "b"),              # duplicate after normalization
        ("App/config.py", "c"),              # case-only collision
        ("app/config.py/inner.py", "d"),     # parent is a file
        ("app/models", "e"),                 # is an existing folder
        ("app/new/x.py", "f"),
        ("../x", "g"),
    ], deletes=["old.py", "missing.py"])

    assert result.files == {"app/config.py": "x", "app/models/user.py": "u", "app/main.py": "a", "app/new/x.py": "f"}
    assert result.written == {"app/main.py": "a", "app/new/x.py": "f"}
    assert result.deleted == ["old.py"]
    assert len(result.rejected) == 6


def test_apply_changes_caps(monkeypatch):
    from app.utils import project_files
    monkeypatch.setattr(project_files, "MAX_FILE_CHARS", 10)
    monkeypatch.setattr(project_files, "MAX_FILES", 2)
    monkeypatch.setattr(project_files, "MAX_PROJECT_CHARS", 15)
    result = apply_changes({}, [("a", "x" * 11), ("b", "x" * 8), ("c", "x" * 8), ("d", "x"), ("e", "x")])
    assert set(result.files) == {"b", "d"}
    assert [r[0] for r in result.rejected] == ["a", "c", "e"]


def test_writes_nested_files_with_lf_and_deletes(out_dir):
    name = write_generated_files("proj", {"app/core/config.py": "X = 1\n", "run.sh": "#!/bin/sh\necho hi\n"})
    assert name == "proj"
    assert (out_dir / "proj" / "run.sh").read_bytes() == b"#!/bin/sh\necho hi\n"
    write_generated_files("proj", {}, deletes=["app/core/config.py"])
    assert not (out_dir / "proj" / "app").exists()  # empty parents pruned


@pytest.mark.parametrize("bad", ["../x.py", "/etc/passwd", "a/../../x", "", "."])
def test_writer_rejects_escaping_paths(out_dir, bad):
    with pytest.raises(ValueError):
        write_generated_files("proj", {bad: "x"})


@pytest.mark.parametrize("bad", ["../proj", "Proj", "a/b", "", "-x"])
def test_project_dir_name_validated(out_dir, bad):
    with pytest.raises(ValueError):
        get_project_dir(bad)


def test_render_files_budget_priority_and_truncation():
    files = {"a.py": "a" * 5000, "b.py": "b" * 5000, "big.py": "c" * 50_000}
    out = render_files(files, budget=12_000, boundary="BND", priority=["big.py"])
    assert len(out.text) <= 12_000
    assert out.truncated == ["big.py"] and "[TRUNCATED" in out.text
    assert set(out.omitted) == {"a.py", "b.py"}
    assert "a.py" in out.text and "b.py" in out.text  # listed by name


def test_batch_files_covers_everything_within_budget():
    files = {f"f{i}.py": "x" * 3000 for i in range(10)}
    batches = batch_files(files, budget=10_000, boundary="BND")
    assert len(batches) > 1
    assert [p for b in batches for p in b] == list(files)
