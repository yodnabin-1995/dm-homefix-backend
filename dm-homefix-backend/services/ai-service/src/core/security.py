"""Internal service authentication — all AI endpoints require x-internal-service header."""
from fastapi import HTTPException, Security, status
from fastapi.security import APIKeyHeader
from src.core.config import get_settings

API_KEY_HEADER = APIKeyHeader(name="x-internal-service", auto_error=False)


async def require_internal_key(api_key: str | None = Security(API_KEY_HEADER)) -> str:
    settings = get_settings()
    if not api_key or api_key != settings.internal_service_key:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing or invalid internal service key",
        )
    return api_key
