import asyncio
import hashlib
import io
import logging
import uuid
import zipfile
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Annotated, Any

import psycopg
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from langgraph.errors import GraphRecursionError
from langgraph.types import Command
from psycopg_pool import PoolTimeout
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator

from app.config import (
    API_KEYS,
    AUTH_DISABLED,
    CORS_ORIGINS,
    GOOGLE_API_KEY,
    GRAPH_RECURSION_LIMIT,
    LOG_LEVEL,
    MAX_PROMPT_CHARS,
)
from app.graph import workflow as wf
from app.graph.checkpointer import close_checkpointer, get_pool, init_checkpointer
from app.llm.gemini import LLMConfigError, LLMError
from app.schemas.state import AgentState
from app.schemas.stack import CustomStack
from app.security import ANONYMOUS, require_caller, run_limiter
from app.utils.file_writer import delete_project_dir, project_dir_name
from app.utils.interrupt_helpers import extract_interrupt, interrupt_from_snapshot
from app.utils.locks import CapacityError, ThreadBusyError, run_slot, thread_lock
from app.utils.paths import try_normalize

logging.basicConfig(
    level=LOG_LEVEL,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("forgeapi")

# State keys never sent to clients.
_PRIVATE_KEYS = {"owner", "__interrupt__"}


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not API_KEYS and not AUTH_DISABLED:
        raise RuntimeError(
            "Refusing to start without authentication: set API_KEYS "
            "(or AUTH_DISABLED=true for local development only)."
        )
    if AUTH_DISABLED:
        logger.warning("AUTH_DISABLED=true: the API is open to anyone who can reach it")
    if "*" in CORS_ORIGINS:
        logger.warning("CORS_ORIGINS contains '*': any website can call this API from a browser")

    await init_checkpointer()
    try:
        wf.create_workflow()
        yield
    finally:
        wf.workflow = None
        await close_checkpointer()


app = FastAPI(title="Agentic Backend Engineer", lifespan=lifespan)

# Auth is a header, not a cookie, so credentialed CORS is unnecessary.
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type", "X-API-Key"],
    expose_headers=["Content-Disposition", "X-Review-Status", "Retry-After"],
)

Caller = Annotated[str, Depends(require_caller)]


class StartRequest(BaseModel):
    prompt: str = Field(max_length=MAX_PROMPT_CHARS)
    # Optional client-chosen id, so a client can poll /api/state while this request runs.
    thread_id: uuid.UUID | None = None

    @field_validator("prompt")
    @classmethod
    def prompt_not_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("prompt cannot be empty")
        return v.strip()


class ClarifyRequest(BaseModel):
    thread_id: uuid.UUID
    # Omitted → true when no custom_stack is given, false when one is.
    use_recommended: bool | None = None
    custom_stack: CustomStack | None = None
    notes: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] | None = None

    @model_validator(mode="after")
    def check_choice(self):
        if self.use_recommended is None:
            self.use_recommended = self.custom_stack is None
        if self.use_recommended and self.custom_stack is not None:
            raise ValueError("Send either use_recommended=true or custom_stack, not both")
        if not self.use_recommended and self.custom_stack is None:
            raise ValueError("custom_stack is required when use_recommended=false")
        return self


def _config(thread_id: str) -> dict:
    return {
        "configurable": {"thread_id": thread_id},
        "recursion_limit": GRAPH_RECURSION_LIMIT,
    }


def _require_workflow():
    if wf.workflow is None:
        raise HTTPException(status_code=503, detail="Workflow not ready")
    return wf.workflow


def _owns(values: dict | None, caller: str) -> bool:
    if not values:
        return False
    return values.get("owner", ANONYMOUS) == caller


def _public(values: dict | None) -> dict:
    return {k: v for k, v in (values or {}).items() if k not in _PRIVATE_KEYS}


def _not_found() -> HTTPException:
    # Same response for "missing" and "someone else's", so thread ids can't be probed.
    return HTTPException(status_code=404, detail="Thread not found")


def _error(status: int, message: str, thread_id: str, retryable: bool) -> HTTPException:
    detail: dict[str, Any] = {"message": message, "thread_id": thread_id, "retryable": retryable}
    if retryable:
        detail["retry"] = f"/api/resume/{thread_id}"
    return HTTPException(status_code=status, detail=detail)


async def _owned_snapshot(workflow, thread_id: str, caller: str):
    snapshot = await workflow.aget_state(_config(thread_id))
    if not snapshot or not _owns(snapshot.values, caller):
        raise _not_found()
    return snapshot


PrepareInput = Callable[[Any], Awaitable[Any]]


async def _run(thread_id: str, caller: str, prepare: PrepareInput, *, new_run: bool = False) -> dict:
    """
    Validate and run the graph under the thread lock (so checks and the run are atomic),
    until it finishes or hits an interrupt, and shape the API response.
    """
    workflow = _require_workflow()
    config = _config(thread_id)

    try:
        async with run_slot(), thread_lock(thread_id):
            snapshot = await workflow.aget_state(config)
            graph_input = await prepare(snapshot)
            # The quota counts runs started. Answering the approval question or resuming after
            # a failure continues a run already paid for, so it doesn't use another slot.
            if new_run:
                run_limiter.check(caller)

            result = await workflow.ainvoke(graph_input, config=config)

            interrupt_payload = extract_interrupt(result)
            if interrupt_payload is None:
                interrupt_payload = interrupt_from_snapshot(await workflow.aget_state(config))
    except HTTPException:
        raise
    except ThreadBusyError:
        raise HTTPException(status_code=409, detail="This thread is already running") from None
    except CapacityError:
        raise HTTPException(
            status_code=503, detail="Server is at capacity; try again shortly",
            headers={"Retry-After": "30"},
        ) from None
    except LLMConfigError as exc:
        logger.error("LLM not configured: %s", exc)
        raise _error(503, "The language model is not configured on the server", thread_id, False) from exc
    except LLMError as exc:
        logger.warning("LLM failure on thread %s: %s", thread_id, exc)
        raise _error(502, "The language model request failed", thread_id, exc.retryable) from exc
    except GraphRecursionError as exc:
        logger.error("Recursion limit on thread %s", thread_id)
        raise _error(500, "Workflow exceeded its step limit", thread_id, True) from exc
    except (psycopg.Error, PoolTimeout) as exc:
        logger.exception("Database error on thread %s", thread_id)
        raise _error(503, "Database unavailable", thread_id, True) from exc
    except OSError as exc:
        logger.exception("Filesystem error on thread %s", thread_id)
        raise _error(500, "Failed to write project files", thread_id, True) from exc
    except Exception as exc:
        logger.exception("Unexpected error on thread %s", thread_id)
        raise _error(500, "Internal error while running the workflow", thread_id, True) from exc

    state = _public(result if isinstance(result, dict) else {})

    if interrupt_payload:
        return {
            "thread_id": thread_id,
            "status": "interrupted",
            "hitl": True,
            "interrupt": interrupt_payload,
            "state": state,
        }

    return {
        "thread_id": thread_id,
        "status": "completed",
        "hitl": False,
        "state": state,
        "done": bool(state.get("review_passed")),
        "review_passed": bool(state.get("review_passed")),
        "review_exhausted": bool(state.get("review_exhausted")),
        "project_path": state.get("project_path"),
    }


@app.get("/health")
async def health():
    """Liveness: the process is up and serving."""
    return {"status": "ok", "workflow_ready": wf.workflow is not None}


@app.get("/ready")
async def ready():
    """Readiness: database reachable, workflow compiled, LLM configured."""
    checks = {"workflow": wf.workflow is not None, "llm_configured": bool(GOOGLE_API_KEY)}
    pool = get_pool()
    checks["database"] = False
    if pool is not None:
        try:
            async with pool.connection(timeout=5) as conn:
                await conn.execute("SELECT 1")
            checks["database"] = True
        except Exception:
            logger.warning("Readiness check: database unreachable", exc_info=True)
    ok = all(checks.values())
    return JSONResponse(status_code=200 if ok else 503, content={"ready": ok, **checks})


@app.post("/api/start")
async def start_generation(payload: StartRequest, caller: Caller):
    _require_workflow()
    thread_id = str(payload.thread_id or uuid.uuid4())

    async def prepare(snapshot) -> AgentState:
        if snapshot and snapshot.values:
            raise HTTPException(status_code=409, detail="thread_id is already in use; generate a new one")
        return {
            "user_prompt": payload.prompt,
            "thread_id": thread_id,
            "owner": caller,
            "review_iteration": 0,
            "current_step_index": 0,
            "generated_files": {},
            "messages": [],
        }

    return await _run(thread_id, caller, prepare, new_run=True)


@app.post("/api/clarify")
async def submit_clarification(payload: ClarifyRequest, caller: Caller):
    """Resume HITL interrupt with human stack decision."""
    thread_id = str(payload.thread_id)

    async def prepare(snapshot):
        if not snapshot or not _owns(snapshot.values, caller):
            raise _not_found()
        if interrupt_from_snapshot(snapshot) is None:
            raise HTTPException(status_code=400, detail="No pending interrupt for this thread")
        resume: dict[str, Any] = {"use_recommended": payload.use_recommended}
        if payload.custom_stack is not None:
            resume["custom_stack"] = payload.custom_stack.model_dump()
        if payload.notes:
            resume["notes"] = payload.notes
        return Command(resume=resume)

    return await _run(thread_id, caller, prepare)


@app.post("/api/resume/{thread_id}")
async def resume_after_failure(thread_id: uuid.UUID, caller: Caller):
    """Continue a run from its last checkpoint, e.g. after an LLM error."""
    tid = str(thread_id)

    async def prepare(snapshot):
        if not snapshot or not _owns(snapshot.values, caller):
            raise _not_found()
        if interrupt_from_snapshot(snapshot) is not None:
            raise HTTPException(status_code=400, detail="Thread is waiting for input; use /api/clarify")
        if not snapshot.next:
            raise HTTPException(status_code=400, detail="Thread has already completed")
        return None

    return await _run(tid, caller, prepare)


def _files_revision(files: dict[str, str]) -> str:
    """Changes whenever any generated file is added, removed or edited."""
    digest = hashlib.blake2b(digest_size=12)
    for path in sorted(files):
        digest.update(path.encode("utf-8", "surrogatepass") + b"\0")
        digest.update(files[path].encode("utf-8", "surrogatepass") + b"\0")
    return digest.hexdigest()


@app.get("/api/state/{thread_id}")
async def get_state(thread_id: uuid.UUID, caller: Caller, include_files: bool = True):
    """
    Run state. Pollers should pass include_files=false and refetch with files only when
    files_revision changes: generated code can be megabytes.
    """
    workflow = _require_workflow()
    snapshot = await _owned_snapshot(workflow, str(thread_id), caller)
    pending = interrupt_from_snapshot(snapshot)
    values = _public(snapshot.values)
    files = values.get("generated_files") or {}
    revision = await asyncio.to_thread(_files_revision, files) if files else ""
    if not include_files:
        values["generated_files"] = {}

    return {
        "values": values,
        "files_revision": revision,
        "file_count": len(files),
        "next": snapshot.next,
        "interrupt": pending,
        "hitl_waiting": pending is not None,
    }


def _review_status(values: dict) -> str:
    if values.get("review_passed"):
        return "passed"
    if values.get("review_exhausted"):
        return "exhausted"
    return "in_progress"


_zip_slots = asyncio.Semaphore(2)


def _build_zip(root: str, files: dict[str, str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for raw_path, content in sorted(files.items()):
            path = try_normalize(raw_path)
            if path is None or path != raw_path:
                logger.warning("Skipping unsafe path in zip for %s: %r", root, raw_path)
                continue
            zf.writestr(f"{root}/{path}", content)
    return buffer.getvalue()


@app.get("/api/projects/{thread_id}/download")
async def download_project(thread_id: uuid.UUID, caller: Caller):
    """Download the generated project as a zip archive. Size is bounded by MAX_PROJECT_CHARS."""
    workflow = _require_workflow()
    tid = str(thread_id)
    snapshot = await _owned_snapshot(workflow, tid, caller)

    files: dict[str, str] = snapshot.values.get("generated_files") or {}
    if not files:
        raise HTTPException(status_code=404, detail="No files generated yet")

    root = project_dir_name(snapshot.values.get("project_name", "generated-api"), tid)
    # Each zip is built in memory (bounded by MAX_PROJECT_CHARS), so cap how many at once.
    if _zip_slots.locked():
        raise HTTPException(
            status_code=503, detail="Too many downloads in progress; try again shortly",
            headers={"Retry-After": "5"},
        )
    async with _zip_slots:
        data = await asyncio.to_thread(_build_zip, root, files)

    return Response(
        content=data,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{root}.zip"',
            "X-Review-Status": _review_status(snapshot.values),
        },
    )


@app.delete("/api/projects/{thread_id}", status_code=204)
async def delete_project(thread_id: uuid.UUID, caller: Caller):
    """Delete a thread's checkpoints and its generated files."""
    workflow = _require_workflow()
    tid = str(thread_id)
    try:
        async with thread_lock(tid):
            snapshot = await _owned_snapshot(workflow, tid, caller)
            project_path = snapshot.values.get("project_path")
            # Files first: if that fails, the checkpoint (and so the path) survives for a retry,
            # instead of leaving a folder nothing refers to any more.
            if project_path:
                try:
                    await asyncio.to_thread(delete_project_dir, project_path)
                except ValueError:
                    logger.warning("Not deleting unexpected project path %r", project_path)
            await workflow.checkpointer.adelete_thread(tid)
    except ThreadBusyError:
        raise HTTPException(status_code=409, detail="This thread is running; try again when it finishes") from None
    except OSError:
        logger.exception("Could not delete project files for %s", tid)
        raise HTTPException(
            status_code=500, detail="Could not delete the project files; the run was kept, try again"
        ) from None
    except (psycopg.Error, PoolTimeout):
        logger.exception("Database error deleting %s", tid)
        raise HTTPException(status_code=503, detail="Database unavailable; try again shortly") from None
    return Response(status_code=204)
