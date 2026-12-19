"""
Per-thread mutual exclusion that also holds across worker processes and replicas.

An in-process asyncio.Lock rejects duplicates cheaply; a Postgres session advisory lock
(held on a dedicated pool connection for the duration of the run) covers other processes.
If that connection dies, Postgres releases the lock automatically.
"""

import asyncio
import hashlib
import logging
import weakref
from contextlib import asynccontextmanager

from app.config import MAX_CONCURRENT_RUNS
from app.graph.checkpointer import get_pool

logger = logging.getLogger("forgeapi.locks")

_local_locks: "weakref.WeakValueDictionary[str, asyncio.Lock]" = weakref.WeakValueDictionary()
_active_runs = 0


class ThreadBusyError(RuntimeError):
    pass


class CapacityError(RuntimeError):
    pass


def _advisory_key(thread_id: str) -> int:
    return int.from_bytes(hashlib.sha256(thread_id.encode()).digest()[:8], "big", signed=True)


async def _discard(conn) -> None:
    try:
        await conn.close()
    except Exception:
        pass


async def _release(conn, key: int, thread_id: str) -> None:
    """Unlock; if that fails or the lock wasn't held, close the connection so the pool drops it."""
    try:
        row = await (await conn.execute("SELECT pg_advisory_unlock(%s) AS ok", (key,))).fetchone()
        if row and row["ok"]:
            return
        logger.warning("Advisory lock for %s was not held at release; discarding connection", thread_id)
    except Exception:
        logger.warning("Could not release advisory lock for %s; discarding connection", thread_id)
    await _discard(conn)


@asynccontextmanager
async def thread_lock(thread_id: str):
    lock = _local_locks.get(thread_id)
    if lock is None:
        lock = asyncio.Lock()
        _local_locks[thread_id] = lock
    if lock.locked():
        raise ThreadBusyError(thread_id)

    async with lock:
        pool = get_pool()
        if pool is None:  # tests / in-memory checkpointer
            yield
            return

        key = _advisory_key(thread_id)
        async with pool.connection() as conn:
            try:
                row = await (await conn.execute("SELECT pg_try_advisory_lock(%s) AS ok", (key,))).fetchone()
            except BaseException:
                # Cancelled or failed mid-query: we can't know whether the lock was taken, so the
                # connection must not go back to the pool (closing it releases any session lock).
                await _discard(conn)
                raise
            if not row["ok"]:
                raise ThreadBusyError(thread_id)
            try:
                yield
            finally:
                # Pool connections run in autocommit, so returning one to the pool does NOT release a
                # session advisory lock. Finish the release even if this task is being cancelled.
                release = asyncio.ensure_future(_release(conn, key, thread_id))
                try:
                    await asyncio.shield(release)
                except asyncio.CancelledError:
                    await release
                    raise


@asynccontextmanager
async def run_slot():
    """Cap concurrent workflow runs in this process (each holds a DB connection and LLM quota)."""
    global _active_runs
    if _active_runs >= MAX_CONCURRENT_RUNS:
        raise CapacityError()
    _active_runs += 1
    try:
        yield
    finally:
        _active_runs -= 1
