"""
PostgreSQL async client for AI service.
Used for ai_requests audit log, ai_jobs, ai_knowledge_chunks, ai_risk_flags.
Per spec §6.1 — AI must not query other services' databases.
"""
from __future__ import annotations
import asyncpg
from src.core.config import get_settings
from src.core.logging import get_logger

logger = get_logger(__name__)

_pool: asyncpg.Pool | None = None


async def get_pool() -> asyncpg.Pool | None:
    global _pool
    if _pool is None:
        try:
            settings = get_settings()
            # asyncpg uses different URL format — replace asyncpg with postgresql
            url = settings.database_url.replace("postgresql+asyncpg://", "postgresql://")
            _pool = await asyncpg.create_pool(url, min_size=2, max_size=10)
            logger.info("postgres_pool_created")
        except Exception as e:
            logger.warning("postgres_pool_failed", error=str(e))
            _pool = None
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool:
        await _pool.close()
        _pool = None


async def log_ai_request(
    request_id: str,
    capability: str,
    provider: str,
    model: str | None,
    status: str,
    latency_ms: int | None = None,
) -> None:
    """
    Write audit record for every AI request.
    Per spec §9.5 — record capability, provider, model, timestamp, latency.
    """
    pool = await get_pool()
    if pool is None:
        return
    try:
        await pool.execute(
            """
            INSERT INTO ai_requests (request_id, capability, provider, model, status, latency_ms)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (request_id) DO NOTHING
            """,
            request_id, capability, provider, model, status, latency_ms,
        )
    except Exception as e:
        logger.warning("audit_log_failed", request_id=request_id, error=str(e))
