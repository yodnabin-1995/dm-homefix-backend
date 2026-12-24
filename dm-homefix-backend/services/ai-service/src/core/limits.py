"""
Rate limiting using Redis.
Per spec §10.1 — per-user/IP limits, model budgets.
"""
from fastapi import HTTPException, Request, status
from src.core.logging import get_logger

logger = get_logger(__name__)


async def check_rate_limit(request: Request, key: str, max_per_minute: int = 60) -> None:
    """Redis sliding window rate limiter. Skips silently if Redis unavailable."""
    redis = getattr(request.app.state, "redis", None)
    if redis is None:
        return
    try:
        full_key = f"ai:rl:{key}"
        current = await redis.incr(full_key)
        if current == 1:
            await redis.expire(full_key, 60)
        if current > max_per_minute:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Rate limit exceeded: {max_per_minute} requests/minute",
            )
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("rate_limit_check_failed", error=str(e))
