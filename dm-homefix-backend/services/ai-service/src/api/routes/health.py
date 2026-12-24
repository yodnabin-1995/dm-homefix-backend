from fastapi import APIRouter
from src.api.schemas.common import HealthResponse, ReadinessResponse
from src.core.model_router import get_model_router
from src.core.config import get_settings

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
async def liveness() -> HealthResponse:
    """Liveness — 200 if process is running. Never calls any AI provider."""
    return HealthResponse(status="ok")


@router.get("/ready", response_model=ReadinessResponse)
async def readiness() -> ReadinessResponse:
    """
    Readiness — checks Ollama (primary) and Gemini (fallback).
    Returns 'ok' if Ollama is up. 'degraded' if only Gemini available. 
    'unavailable' if neither works.
    """
    settings = get_settings()
    model_router = get_model_router()
    status = await model_router.provider_status()

    ollama_ok: bool = status["ollama"]
    gemini_ok: bool = status["gemini"]

    checks = {
        "ollama_primary": ollama_ok,
        "gemini_fallback": gemini_ok,
        "gemini_key_configured": settings.gemini_available,
        "any_llm_available": ollama_ok or gemini_ok,
    }

    if ollama_ok:
        overall = "ok"
    elif gemini_ok:
        overall = "degraded"  # Working but on fallback
    else:
        overall = "unavailable"

    return ReadinessResponse(status=overall, checks=checks)
