"""
DM HomeFix AI Service — FastAPI application entry point.
Ollama primary (local Docker), Gemini fallback (cloud).
Bilingual: English + Amharic.

Endpoints:
  GET  /ai/v1/health              — liveness (never calls LLM)
  GET  /ai/v1/ready               — readiness
  GET  /ai/v1/metrics             — Prometheus metrics
  GET  /ai/v1/docs                — Swagger UI (dev only)
  POST /ai/v1/matching/rank       — rank technicians (deterministic rules)
  POST /ai/v1/assistant/answer    — support assistant EN/AM with RAG
  POST /ai/v1/risk/analyze        — fraud/abuse flags (admin review required)
  POST /ai/v1/documents/extract   — OCR extraction (Phase 5)
  POST /ai/v1/recommendations     — service/tech recommendations
  POST /ai/v1/knowledge/ingest    — ingest policy docs into pgvector (admin)
"""
import time
import uuid
from contextlib import asynccontextmanager
from typing import AsyncGenerator

import structlog
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from prometheus_client import Counter, Histogram, generate_latest, CONTENT_TYPE_LATEST
from starlette.responses import Response

from src.core.config import get_settings
from src.core.logging import configure_logging, get_logger
from src.core.model_router import get_model_router
from src.integrations.redis.client import get_redis, close_redis
from src.integrations.postgres.client import get_pool, close_pool
from src.workers.event_worker import connect_consumer, close_consumer
from src.api.routes import health, matching, assistant, risk, documents, recommendations, knowledge

configure_logging()
logger = get_logger(__name__)

# ── Prometheus metrics ────────────────────────────────────────────────────────
ai_requests_total = Counter(
    "ai_requests_total",
    "Total AI requests by capability and provider",
    ["capability", "provider", "status"],
)
ai_request_duration = Histogram(
    "ai_request_duration_seconds",
    "AI request latency by capability",
    ["capability"],
    buckets=[0.1, 0.5, 1, 2, 5, 10, 20, 30, 60],
)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    settings = get_settings()
    logger.info("ai_service_starting", env=settings.app_env)

    # Redis (non-fatal if unavailable)
    app.state.redis = await get_redis()

    # PostgreSQL pool (non-fatal if unavailable)
    app.state.db = await get_pool()

    # RabbitMQ consumer with all event handlers registered
    await connect_consumer()

    # Check provider status
    router = get_model_router()
    status = await router.provider_status()
    logger.info(
        "providers_status",
        ollama=status["ollama"],
        gemini=status["gemini"],
        gemini_key_configured=settings.gemini_available,
        primary=status.get("primary", "ollama"),
    )

    if not status["ollama"] and not status["gemini"]:
        logger.warning(
            "no_llm_available",
            hint=(
                "Ollama: run 'docker compose up -d ollama' then "
                "'docker exec dmhomefix-ollama ollama pull llama3.2' | "
                "Gemini: set GEMINI_API_KEY=AIzaSy... in .env"
            ),
        )

    logger.info("ai_service_started")
    yield

    # Shutdown
    await close_redis()
    await close_pool()
    await close_consumer()
    await router.close()
    logger.info("ai_service_stopped")


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title="DM HomeFix AI Service",
        description=(
            "AI capabilities for DM HomeFix — Ollama primary, Gemini fallback.\n\n"
            "**Internal only** — all endpoints require `x-internal-service` header.\n\n"
            "Capabilities:\n"
            "- Matching: deterministic rules-based technician ranking\n"
            "- Assistant: RAG-powered support in English and Amharic\n"
            "- Risk: fraud/abuse detection flags (always admin review)\n"
            "- OCR: document field extraction (Phase 5)\n"
            "- Recommendations: related categories and popular services\n"
            "- Knowledge: ingest policy docs into pgvector"
        ),
        version="1.0.0",
        docs_url="/ai/v1/docs" if settings.app_env == "development" else None,
        redoc_url=None,
        lifespan=lifespan,
    )

    # CORS — dev only
    if settings.app_env == "development":
        app.add_middleware(
            CORSMiddleware,
            allow_origins=["http://localhost:5173", "http://localhost:5174"],
            allow_methods=["*"],
            allow_headers=["*"],
        )

    # ── Request ID + latency tracking ─────────────────────────────────────────
    @app.middleware("http")
    async def request_middleware(request: Request, call_next):  # type: ignore[no-untyped-def]
        req_id = request.headers.get("x-request-id", str(uuid.uuid4()))
        structlog.contextvars.clear_contextvars()
        structlog.contextvars.bind_contextvars(request_id=req_id)
        start = time.time()
        response = await call_next(request)
        duration_ms = int((time.time() - start) * 1000)
        response.headers["x-request-id"] = req_id
        response.headers["x-response-time-ms"] = str(duration_ms)
        return response

    # ── Global error handler — never expose internals ─────────────────────────
    @app.exception_handler(Exception)
    async def global_error(request: Request, exc: Exception) -> JSONResponse:
        logger.error("unhandled_exception", error=str(exc), path=str(request.url))
        return JSONResponse(
            status_code=500,
            content={"error": "internal_server_error"},
        )

    # ── Prometheus metrics endpoint ───────────────────────────────────────────
    @app.get("/ai/v1/metrics", include_in_schema=False)
    async def metrics() -> Response:
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)

    # ── Routes ────────────────────────────────────────────────────────────────
    prefix = "/ai/v1"
    app.include_router(health.router, prefix=prefix)
    app.include_router(matching.router, prefix=prefix)
    app.include_router(assistant.router, prefix=prefix)
    app.include_router(risk.router, prefix=prefix)
    app.include_router(documents.router, prefix=prefix)
    app.include_router(recommendations.router, prefix=prefix)
    app.include_router(knowledge.router, prefix=prefix)

    return app


app = create_app()
