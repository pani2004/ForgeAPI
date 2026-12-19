import asyncio
import json

from pydantic import BaseModel, Field

from app.config import MAX_CONTEXT_CHARS
from app.llm.gemini import invoke_structured
from app.schemas.state import AgentState
from app.utils.context import new_boundary, render_files, untrusted_notice, wrap
from app.utils.file_writer import project_dir_name, write_generated_files
from app.utils.paths import try_normalize
from app.utils.project_files import apply_changes


class GeneratedFile(BaseModel):
    path: str = Field(description="Relative file path, forward slashes, e.g. app/main.py")
    content: str = Field(description="Complete file content")


class GeneratedStepOutput(BaseModel):
    # A list of objects (not a dict with dynamic keys): Gemini's JSON-schema subset handles
    # fixed-property objects reliably, additionalProperties maps much less so.
    files: list[GeneratedFile] = Field(default_factory=list)
    delete: list[str] = Field(
        default_factory=list,
        description="Existing file paths to remove (e.g. after a rename). Usually empty.",
    )


GENERATOR_PROMPT = """
You are a senior backend engineer generating production-ready code.

{notice}

User request:
{user_prompt}

Project context (requirements, chosen stack, user's notes):
{context}

Project name:
{project_name}

Full implementation plan (for context — only implement the current task):
{plan_outline}

Current task:
{step}

Review feedback to fix (empty unless this task is a review fix):
{review_feedback}

Existing project files (current contents; keep imports, names and interfaces consistent with these):
{existing_files}

Rules:
- Generate only the files needed for the current task
- Return complete file contents, not snippets or diffs
- When updating an existing file, return its full new content and preserve everything that still applies
- To rename or remove a file, list the old path in `delete`; never delete files you did not replace
- CRITICAL: match the language and framework in the chosen stack exactly
  - Use the correct file extension (.py, .ts, .js, .go, .java, etc.)
  - Use idiomatic syntax, imports, and patterns for that language/framework
  - Do NOT apply Python/FastAPI patterns to a non-Python stack
- Enforce modular separation of concerns regardless of stack:
  - Routes / controllers  — HTTP layer only, no business logic
  - Services              — all business logic lives here
  - Repositories / DAOs   — all data access lives here
  - Models / Entities     — ORM or struct definitions
  - Schemas / DTOs        — input/output validation
  - Config / core         — cross-cutting concerns (auth, middleware, env)
- Use the folder structure the planner defined — do not invent new paths
- Use relative paths with forward slashes only (no leading "/", no "./", no "..")
- Do not create files under .git/, .vscode/, .idea/ or .devcontainer/
- Only import modules that already exist above or that you create in this task / the plan
- Keep routes thin; delegate to services
- Keep data access out of routes/services; use repositories
- Use the stack's native pattern for dependency injection or middleware
- Never hard-code secrets; read them from environment variables
- Reuse existing modules; do not duplicate logic across files
- Keep naming consistent across all layers
- Do not include markdown fences in file contents
"""


def _fix_step(feedback: list[dict]) -> dict:
    targets = [p for p in dict.fromkeys(try_normalize(i.get("file")) for i in feedback) if p]
    return {
        "step_number": 0,
        "title": "Apply review feedback",
        "description": "Fix every issue reported by the review agent. "
        "Create any missing files the review mentions. Leave unrelated files unchanged.",
        "files": targets,
    }


async def generator_agent(state: AgentState) -> dict:
    stack = state.get("user_stack") or state.get("recommended_stack", {})
    plan = state.get("plan", [])
    generated_files = dict(state.get("generated_files", {}))
    current_step_index = state.get("current_step_index", 0)
    feedback = state.get("review_feedback") or []

    if not plan:
        raise RuntimeError("generator_agent requires a non-empty plan")

    if current_step_index < len(plan):
        current_step = plan[current_step_index]
        next_step_index = current_step_index + 1
        feedback_for_prompt: list = []
    else:
        # Plan complete and review failed: fix the reported issues.
        current_step = _fix_step(feedback)
        next_step_index = current_step_index
        feedback_for_prompt = feedback

    project_name = state.get("project_name", "generated-api")
    plan_outline = "\n".join(
        f"{s.get('step_number')}. {s.get('title')}: {', '.join(s.get('files', []))}"
        for s in plan
    )
    b = new_boundary()
    rendered = render_files(
        generated_files, MAX_CONTEXT_CHARS, b, priority=current_step.get("files", [])
    )

    result = await invoke_structured(
        GeneratedStepOutput,
        GENERATOR_PROMPT.format(
            notice=untrusted_notice(b),
            user_prompt=wrap("USER_REQUEST", state["user_prompt"], b),
            context=wrap(
                "PROJECT_CONTEXT",
                json.dumps(
                    {
                        "requirements": state.get("requirements", {}),
                        "stack": stack,
                        "notes": state.get("user_notes", ""),
                    },
                    indent=2,
                ),
                b,
            ),
            project_name=project_name,
            # The plan was written by an LLM that read the untrusted request, so it is fenced too.
            plan_outline=wrap("PLAN", plan_outline, b),
            step=wrap("CURRENT_TASK", json.dumps(current_step, indent=2), b),
            review_feedback=wrap("REVIEW_FEEDBACK", json.dumps(feedback_for_prompt, indent=2), b),
            existing_files=rendered.text,
        ),
        temperature=0.1,
    )

    changes = apply_changes(
        generated_files,
        [(f.path, f.content) for f in result.files],
        result.delete,
    )

    dir_name = project_dir_name(project_name, state.get("thread_id"))
    if changes.written or changes.deleted:
        await asyncio.to_thread(write_generated_files, dir_name, changes.written, changes.deleted)

    # Files returned with identical content aren't rewritten on disk, so don't count them.
    changed = [p for p, c in changes.written.items() if generated_files.get(p) != c]
    unchanged = len(changes.written) - len(changed)
    message = (
        f"[Step {current_step.get('step_number', '?')}] "
        f"{current_step.get('title', '')} — wrote {len(changed)} file(s)"
        + (f", deleted {len(changes.deleted)}" if changes.deleted else "")
        + (f", {unchanged} returned unchanged" if unchanged else "")
        + "."
    )
    if changes.rejected:
        shown = "; ".join(f"{p!r}: {why}" for p, why in changes.rejected[:5])
        message += f" Rejected {len(changes.rejected)}: {shown}"

    return {
        "generated_files": changes.files,
        "project_path": dir_name,
        "current_step_index": next_step_index,
        "current_phase": "generation_done",
        "messages": [message],
    }
