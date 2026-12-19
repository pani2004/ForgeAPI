import json

from pydantic import BaseModel, Field

from app.config import MAX_FILES_PER_STEP, MAX_PLAN_STEPS
from app.llm.gemini import LLMError, invoke_structured
from app.schemas.state import AgentState
from app.utils.context import new_boundary, untrusted_notice, wrap
from app.utils.file_writer import slugify_project_name
from app.utils.paths import UnsafePathError, normalize_relative_path, parent_dirs, path_key


class PlanStepModel(BaseModel):
    step_number: int
    title: str
    description: str
    files: list[str] = Field(default_factory=list)


class PlannerOutput(BaseModel):
    project_name: str = Field(description="kebab-case project folder name")
    plan: list[PlanStepModel]


PLANNER_PROMPT = """
You are a senior backend architect creating an implementation plan.

{notice}

User request:
{user_prompt}

Requirements:
{requirements}

Chosen stack and the user's notes:
{stack}

Create a step-by-step implementation plan for a production-ready, modular backend.
Each step must list the exact relative file paths that will be created or updated.
Each step must list at least one file and at most {max_files} files.
Use relative paths with forward slashes: no leading "/" or "./", no "..".
The plan MUST have between 1 and {max_steps} steps; merge small steps where sensible.

CRITICAL — adapt everything below to the chosen stack:
- Use the correct file extension for the language (.py, .ts, .js, .go, .java, etc.)
- Use idiomatic folder names and conventions for the chosen framework
- Use the correct dependency file (requirements.txt, package.json, go.mod, pom.xml, etc.)
- Use the correct entry point (main.py, index.ts, main.go, Application.java, etc.)
- Use framework-native patterns — do NOT apply FastAPI/Python conventions to a non-Python stack

Stack-specific guidance:
- FastAPI / Flask / Django (Python): use .py files, requirements.txt, app/ layout
- Express / NestJS (Node/TypeScript): use .ts or .js, package.json, src/ layout
- Go (Gin / Echo / Fiber): use .go files, go.mod, cmd/ and internal/ layout
- Java (Spring Boot): use .java files, pom.xml or build.gradle, src/main/java/ layout
- Other frameworks: follow their official project structure conventions

Regardless of stack, enforce this separation of concerns in file paths:
  routes (or controllers in MVC)  — HTTP layer only
  services                        — business logic
  repositories / dao / store      — data access only
  models / entities               — data structures / ORM definitions
  schemas / dto / validators      — input/output validation
  config / core / middleware       — cross-cutting concerns
  tests                           — unit and integration tests

Follow this step order (use stack-appropriate file names throughout):
1.  Project bootstrap      — entry point, dependency file, .env.example, README.md
2.  Database setup         — connection/session setup, base model or ORM config
3.  Core / config          — config loader, security helpers, shared dependencies/middleware
4.  Models / Entities      — one file per domain entity
5.  Schemas / DTOs         — input and output validation models per entity
6.  Repositories / DAOs    — data access layer per entity
7.  Services               — business logic per entity
8.  Controllers / Handlers — request handling per entity
9.  Routes                 — route registration per entity + root router
10. Auth                   — auth routes, service, guards/middleware (if needed)
11. Error handling         — global error handler / exception filters
12. Docker                 — Dockerfile, docker-compose.yml (if requested)
13. Tests                  — test file per entity/service
14. README                 — final setup and run instructions
"""


def clean_plan(raw_steps: list[PlanStepModel]) -> tuple[list[dict], list[str], list[str]]:
    """
    Normalize planned paths with the same rules the generator applies.

    Returns (steps, dropped, notes). Across the whole plan, a path differing only in case from
    an earlier one is rewritten to the earlier spelling (a later step may update that file), and
    a path that would need a file and a folder of the same name is dropped: apply_changes would
    reject it, and review would then flag it as missing on every round. Steps left with no
    files are removed and the rest renumbered.
    """
    canonical: dict[str, str] = {}   # path_key -> first spelling
    dir_keys: set[str] = set()       # folders implied by accepted files
    steps: list[dict] = []
    dropped: list[str] = []
    notes: list[str] = []

    for step in raw_steps:
        files: list[str] = []
        seen: set[str] = set()
        for raw in step.files:
            try:
                path = normalize_relative_path(raw)
            except UnsafePathError:
                dropped.append(str(raw))
                continue
            key = path_key(path)
            if key in canonical:
                path = canonical[key]
            elif key in dir_keys or any(path_key(d) in canonical for d in parent_dirs(path)):
                dropped.append(path)  # file/folder name clash with another planned path
                continue
            if key in seen:
                continue
            seen.add(key)
            files.append(path)
            if key not in canonical:
                canonical[key] = path
                dir_keys.update(path_key(d) for d in parent_dirs(path))

        if len(files) > MAX_FILES_PER_STEP:
            notes.append(
                f"Step '{step.title.strip()[:80]}' listed {len(files)} files; kept the first {MAX_FILES_PER_STEP}."
            )
            files = files[:MAX_FILES_PER_STEP]
        if not files:
            notes.append(f"Skipped step '{step.title.strip()[:80]}': it listed no usable files.")
            continue
        steps.append({
            "step_number": len(steps) + 1,
            "title": step.title.strip()[:200],
            "description": step.description.strip()[:2000],
            "files": files,
        })
    return steps, dropped, notes


async def planner_agent(state: AgentState) -> dict:
    stack = state.get("user_stack") or state.get("recommended_stack", {})
    b = new_boundary()

    result = await invoke_structured(
        PlannerOutput,
        PLANNER_PROMPT.format(
            notice=untrusted_notice(b),
            user_prompt=wrap("USER_REQUEST", state["user_prompt"], b),
            requirements=wrap("ANALYSIS", json.dumps(state.get("requirements", {}), indent=2), b),
            stack=wrap(
                "STACK",
                json.dumps({"stack": stack, "notes": state.get("user_notes", "")}, indent=2),
                b,
            ),
            max_steps=MAX_PLAN_STEPS,
            max_files=MAX_FILES_PER_STEP,
        ),
    )

    # Enforced here, not just in the prompt: an oversized plan would blow the recursion
    # limit and token budget; an empty one would generate nothing.
    if not 1 <= len(result.plan) <= MAX_PLAN_STEPS:
        raise LLMError(f"Planner returned {len(result.plan)} steps (allowed 1-{MAX_PLAN_STEPS})")

    plan, dropped, notes = clean_plan(result.plan)
    if not plan:
        raise LLMError("Planner returned no valid file paths")

    message = f"Plan created with {len(plan)} steps."
    if dropped:
        message += f" Dropped unusable planned paths: {dropped[:10]}"
    if notes:
        message += " " + " ".join(notes[:5])

    return {
        "project_name": slugify_project_name(result.project_name),
        "plan": plan,
        "current_step_index": 0,
        "current_phase": "planning_done",
        "messages": [message],
    }
