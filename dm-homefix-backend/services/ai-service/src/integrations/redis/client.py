"""Redis client — cache, rate limits, deduplication keys."""
from __future__ import annotations
import redis.asyncio as redis
from src.core.config import get_settings
from src.core.logging import get_logger

logger = get_logger(__name__)
_client: redis.Redis | None = None


async def get_redis() -> redis.Redis | None:
    global _client
    if _client is None:
        try:
            _client = redis.from_url(get_settings().redis_url, encoding="utf-8", decode_responses=True)
            await _client.ping()
            logger.info("redis_connected")
        except Exception as e:
            logger.warning("redis_unavailable", error=str(e))
            _client = None
    return _client


async def close_redis() -> None:
    global _client
    if _client:
        await _client.aclose()
        _client = None
