"""Structural validation for LLM-supplied relative file paths (no filesystem access)."""

import unicodedata

_WINDOWS_RESERVED = {
    "con", "prn", "aux", "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
}
# Folders whose contents editors/VCS may execute automatically when the project is opened.
_BLOCKED_DIRS = {".git", ".hg", ".svn", ".vscode", ".idea", ".devcontainer", ".husky", ".gitmodules"}
_FORBIDDEN_CHARS = set('<>:"|?*')

# Limits are in UTF-8 bytes: filesystems cap names at 255 bytes, and writes add a temp suffix.
MAX_PATH_LENGTH = 240
MAX_SEGMENT_LENGTH = 120
# Cc: control (C0, DEL, C1), Cf: format (bidi overrides, zero-width), Zl/Zp: line/para separators.
_BANNED_CATEGORIES = {"Cc", "Cf", "Zl", "Zp", "Cs", "Co", "Cn"}


class UnsafePathError(ValueError):
    pass


def normalize_relative_path(raw: object) -> str:
    """
    Return the canonical form ("a/b/c.py") of a safe relative file path, or raise UnsafePathError.

    Collapses "." and empty segments and converts backslashes; rejects anything absolute,
    escaping, directory-like, Windows-hostile, or inside an auto-executing tool folder.
    """
    if not isinstance(raw, str):
        raise UnsafePathError(f"path must be a string, got {type(raw).__name__}")

    # Only plain spaces are trimmed: a trailing newline or tab is rejected, not silently fixed.
    path = raw.strip(" ").replace("\\", "/")
    if not path:
        raise UnsafePathError("empty path")
    if any(unicodedata.category(c) in _BANNED_CATEGORIES for c in path):
        raise UnsafePathError(f"control or invisible formatting characters in path {raw!r}")
    if path.startswith("/"):
        raise UnsafePathError(f"absolute path {raw!r}")
    if path.endswith("/"):
        raise UnsafePathError(f"directory path, expected a file {raw!r}")

    segments = [s for s in path.split("/") if s not in ("", ".")]
    if not segments:
        raise UnsafePathError(f"empty path {raw!r}")

    for seg in segments:
        if seg == "..":
            raise UnsafePathError(f"parent reference in path {raw!r}")
        if _FORBIDDEN_CHARS & set(seg):
            raise UnsafePathError(f"forbidden character in path {raw!r}")
        if seg != seg.strip() or seg.endswith("."):
            raise UnsafePathError(f"segment ends with space or dot in {raw!r}")
        if seg.split(".")[0].lower() in _WINDOWS_RESERVED:
            raise UnsafePathError(f"reserved device name in path {raw!r}")
        if len(seg.encode("utf-8")) > MAX_SEGMENT_LENGTH:
            raise UnsafePathError(f"path segment too long in {raw!r}")
        if seg.lower() in _BLOCKED_DIRS:
            raise UnsafePathError(f"writing into {seg}/ is not allowed: {raw!r}")

    normalized = "/".join(segments)
    if len(normalized.encode("utf-8")) > MAX_PATH_LENGTH:
        raise UnsafePathError(f"path too long {raw!r}")
    return normalized


def try_normalize(raw: object) -> str | None:
    try:
        return normalize_relative_path(raw)
    except UnsafePathError:
        return None


def path_key(path: str) -> str:
    """Case-insensitive identity, so App/x.py and app/x.py cannot both exist (Windows/macOS)."""
    return path.casefold()


def parent_dirs(path: str) -> list[str]:
    parts = path.split("/")
    return ["/".join(parts[:i]) for i in range(1, len(parts))]
