"""Merge an LLM's file changes into the project, enforcing path and size invariants."""

from dataclasses import dataclass, field

from app.config import MAX_FILE_CHARS, MAX_FILES, MAX_PROJECT_CHARS
from app.utils.paths import UnsafePathError, normalize_relative_path, parent_dirs, path_key


@dataclass
class ChangeSet:
    files: dict[str, str]                                       # resulting project files
    written: dict[str, str] = field(default_factory=dict)       # files to write to disk
    deleted: list[str] = field(default_factory=list)            # files to remove from disk
    rejected: list[tuple[str, str]] = field(default_factory=list)  # (raw path, reason)


def apply_changes(
    existing: dict[str, str],
    upserts: list[tuple[str, str]],
    deletes: list[str] = (),
) -> ChangeSet:
    """
    Invariants of the result: every path is normalized; no two paths differ only by case;
    no path is also a directory of another path; per-file, file-count and total size caps hold.
    Offending changes are rejected individually (with a reason) instead of failing the batch.
    """
    files = dict(existing)
    result = ChangeSet(files=files)
    by_key = {path_key(p): p for p in files}

    for raw in deletes:
        try:
            path = normalize_relative_path(raw)
        except UnsafePathError as exc:
            result.rejected.append((str(raw), f"delete: {exc}"))
            continue
        actual = by_key.pop(path_key(path), None)
        if actual is None:
            result.rejected.append((str(raw), "delete: no such file"))
            continue
        del files[actual]
        result.written.pop(actual, None)
        result.deleted.append(actual)

    seen_in_batch: set[str] = set()
    for raw, content in upserts:
        try:
            path = normalize_relative_path(raw)
        except UnsafePathError as exc:
            result.rejected.append((str(raw), str(exc)))
            continue
        key = path_key(path)

        if key in seen_in_batch:
            result.rejected.append((raw, f"duplicate of another file in this response ({path})"))
            continue
        if not isinstance(content, str):
            result.rejected.append((raw, "content is not text"))
            continue
        if len(content) > MAX_FILE_CHARS:
            result.rejected.append((raw, f"file exceeds {MAX_FILE_CHARS} characters"))
            continue

        current = by_key.get(key)
        if current is not None and current != path:
            result.rejected.append((raw, f"differs only in letter case from existing {current}"))
            continue

        dir_keys = {path_key(d) for d in parent_dirs(path)}
        if dir_keys & by_key.keys():
            result.rejected.append((raw, "a parent folder of this path is an existing file"))
            continue
        if current is None and any(k.startswith(key + "/") for k in by_key):
            result.rejected.append((raw, "this path is an existing folder"))
            continue

        if current is None and len(files) >= MAX_FILES:
            result.rejected.append((raw, f"project already has the maximum of {MAX_FILES} files"))
            continue
        projected = sum(map(len, files.values())) - len(files.get(path, "")) + len(content)
        if projected > MAX_PROJECT_CHARS:
            result.rejected.append((raw, f"project would exceed {MAX_PROJECT_CHARS} characters"))
            continue

        seen_in_batch.add(key)
        files[path] = content
        by_key[key] = path
        result.written[path] = content
        if path in result.deleted:
            result.deleted.remove(path)

    return result
