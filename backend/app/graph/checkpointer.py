from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

from app.config import DATABASE_URL, DB_POOL_MAX_SIZE

_pool: AsyncConnectionPool | None = None
_checkpointer: AsyncPostgresSaver | None = None


async def init_checkpointer() -> AsyncPostgresSaver:
    """Open the pool and run migrations. Globals are only set once everything succeeded."""
    global _pool, _checkpointer

    if _checkpointer is not None:
        return _checkpointer

    pool = AsyncConnectionPool(
        conninfo=DATABASE_URL,
        min_size=2,
        max_size=DB_POOL_MAX_SIZE,
        max_idle=300.0,
        max_lifetime=3600.0,
        # Validate connections on checkout so a DB restart doesn't surface as request errors.
        check=AsyncConnectionPool.check_connection,
        kwargs={
            "autocommit": True,
            "row_factory": dict_row,
            # Required by AsyncPostgresSaver; also keeps it working behind PgBouncer.
            "prepare_threshold": 0,
        },
        open=False,
    )
    try:
        await pool.open(wait=True, timeout=30)
        checkpointer = AsyncPostgresSaver(pool)
        await checkpointer.setup()
    except BaseException:
        await pool.close()
        raise

    _pool, _checkpointer = pool, checkpointer
    return checkpointer


def get_checkpointer() -> AsyncPostgresSaver:
    if _checkpointer is None:
        raise RuntimeError(
            "Checkpointer not initialized. Call init_checkpointer() first."
        )
    return _checkpointer


def get_pool() -> AsyncConnectionPool | None:
    return _pool


async def close_checkpointer() -> None:
    global _pool, _checkpointer

    pool, _pool, _checkpointer = _pool, None, None
    if pool is not None:
        await pool.close()
