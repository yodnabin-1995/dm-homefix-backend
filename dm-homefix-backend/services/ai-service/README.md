# DM HomeFix AI Service

Python FastAPI AI service inside the NestJS monorepo at `services/ai-service/`.
Gemini (primary) + Ollama (fallback). English + Amharic.

## Structure

```
services/ai-service/
   src/
      main.py                       <- FastAPI app entry point
      core/                         <- config, logging, security, model_router, limits
      api/routes/                   <- health, matching, assistant, risk, documents, recommendations
      api/schemas/                  <- Pydantic request/response models
      modules/
         matching/                  <- rules-based ranker (Phase 2)
         assistant/                 <- LLM support assistant (Phase 1-3)
         rag/                       <- vector retrieval (Phase 3)
         risk_detection/            <- fraud/abuse flags (Phase 4)
         document_ocr/              <- OCR extraction (Phase 5)
         recommendations/           <- service/tech recommendations (Phase 6)
         analytics/                 <- demand forecasting (Phase 6)
      integrations/
         redis/                     <- cache + rate limiting
         postgres/                  <- AI metadata tables + pgvector
         rabbitmq/                  <- event consumer
         business_services/         <- HTTP client to NestJS services
      workers/                      <- RabbitMQ event handlers
      prompts/                      <- prompt templates (Phase 3)
   migrations/                      <- SQL schema (001_initial_schema.sql)
   requirements.txt
   Dockerfile
   .env.example
```

## Endpoints

| Method | Endpoint | Phase | Description |
|---|---|---|---|
| GET | `/ai/v1/health` | 1 | Liveness — never calls LLM |
| GET | `/ai/v1/ready` | 1 | Readiness — Gemini + Ollama status |
| GET | `/ai/v1/metrics` | 1 | Prometheus metrics |
| GET | `/ai/v1/docs` | 1 | Swagger UI (dev only) |
| POST | `/ai/v1/matching/rank` | 2 | Rank technicians (deterministic rules) |
| POST | `/ai/v1/assistant/answer` | 1 | Support assistant EN/AM |
| POST | `/ai/v1/risk/analyze` | 4 | Fraud flags (always admin review) |
| POST | `/ai/v1/documents/extract` | 5 stub | OCR queue |
| POST | `/ai/v1/recommendations` | 6 stub | Recommendations |

## Setup

1. Add Gemini key to root `.env`:
```
GEMINI_API_KEY=your-real-key-here
```

2. Start everything:
```powershell
docker compose up -d
```

3. AI service: http://localhost:8001/ai/v1/docs
   Ollama models auto-downloaded by `ollama-init` container (~2GB, one-time).

## Run tests

```powershell
cd services/ai-service
pip install -r requirements.txt
python -m pytest src/modules/matching/tests/ src/modules/risk_detection/tests/ -v
```

## Security rules (per spec)

- All endpoints require `x-internal-service` header
- Never exposes provider keys or internal stack traces
- User input treated as DATA not instructions (prompt injection protection)
- OCR never approves technicians — admin must verify
- Risk flags always require human review — never automatic action
- National IDs processed locally (Ollama, force_local=True)
