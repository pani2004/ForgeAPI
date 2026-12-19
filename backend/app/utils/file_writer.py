import os
import re
import shutil
import uuid
from pathlib import Path

from app.config import GENERATED_PROJECTS_DIR
from app.utils.paths import normalize_relative_path

_SLUG_INVALID = re.compile(r"[^a-z0-9]+")
_DIR_NAME = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?")
_SLUG_MAX = 48
_SUFFIX_LEN = 12


def slugify_project_name(name: str | None, fallback: str = "generated-api") -> str:
    """Reduce an LLM-supplied name to a safe kebab-case folder name (no separators, no dots)."""
    slug = _SLUG_INVALID.sub("-", (name or "").lower()).strip("-")[:_SLUG_MAX].strip("-")
    return slug or fallback


def project_dir_name(project_name: str | None, thread_id: str | None) -> str:
    """
    Folder name for a run: `<slug>-<12 hex chars of thread id>`. The suffix keeps runs with
    the same project name apart, and the slug cap guarantees it is never truncated.
    """
    slug = slugify_project_name(project_name)
    suffix = re.sub(r"[^0-9a-f]", "", (thread_id or "").lower())[:_SUFFIX_LEN]
    return f"{slug}-{suffix}" if suffix else slug


def _base_dir() -> Path:
    return Path(GENERATED_PROJECTS_DIR).resolve()


def get_project_dir(dir_name: str, create: bool = True) -> Path:
    if not isinstance(dir_name, str) or not _DIR_NAME.fullmatch(dir_name):
        raise ValueError(f"Invalid project directory name: {dir_name!r}")
    base = _base_dir()
    project_dir = base / dir_name
    if create:
        project_dir.mkdir(parents=True, exist_ok=True)
    return project_dir


def _target(project_dir: Path, relative_path: str) -> Path:
    # Paths are normalized upstream; re-check here as defense in depth.
    clean = normalize_relative_path(relative_path)
    target = (project_dir / clean).resolve()
    if not target.is_relative_to(project_dir.resolve()) or target == project_dir.resolve():
        raise ValueError(f"Unsafe path detected and rejected: {relative_path!r}")
    return target


def _atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        with open(tmp, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            tmp.unlink()


def write_generated_files(
    dir_name: str,
    files: dict[str, str],
    deletes: list[str] = (),
) -> str:
    """
    Apply file changes under the project dir and return its folder name (never an absolute path).
    Content is written as UTF-8 bytes, so "\\n" line endings survive on Windows.
    """
    project_dir = get_project_dir(dir_name)

    for relative_path in deletes:
        target = _target(project_dir, relative_path)
        if target.is_file():
            target.unlink()
        parent = target.parent
        while parent != project_dir and parent.is_dir() and not any(parent.iterdir()):
            parent.rmdir()
            parent = parent.parent

    for relative_path, content in files.items():
        target = _target(project_dir, relative_path)
        data = content.encode("utf-8")
        if target.is_file() and target.read_bytes() == data:
            continue
        if target.is_dir():
            raise IsADirectoryError(f"Cannot write file over existing folder: {relative_path!r}")
        _atomic_write(target, data)

    return dir_name


def delete_project_dir(dir_name: str) -> None:
    project_dir = get_project_dir(dir_name, create=False)
    if project_dir.is_dir():
        shutil.rmtree(project_dir)
