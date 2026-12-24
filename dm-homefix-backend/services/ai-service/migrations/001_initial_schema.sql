-- DM HomeFix AI Service — Initial Schema
-- Requires pgvector/pgvector:pg16 image (pgvector extension pre-installed)

-- Extensions (already enabled by init-db.sql but safe to re-run)
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- AI Request audit log (per spec §9.5)
CREATE TABLE IF NOT EXISTS ai_requests (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    request_id  VARCHAR(255) NOT NULL UNIQUE,
    capability  VARCHAR(100) NOT NULL,
    provider    VARCHAR(100) DEFAULT 'ollama',
    model       VARCHAR(100),
    status      VARCHAR(50) NOT NULL,
    latency_ms  INTEGER,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_requests_capability ON ai_requests(capability);
CREATE INDEX IF NOT EXISTS idx_ai_requests_created    ON ai_requests(created_at);

-- Async AI jobs (OCR, ingestion etc.)
CREATE TABLE IF NOT EXISTS ai_jobs (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    job_type        VARCHAR(100) NOT NULL,
    source_service  VARCHAR(100),
    object_ref      TEXT,
    status          VARCHAR(50) NOT NULL DEFAULT 'pending',
    attempts        INTEGER NOT NULL DEFAULT 0,
    error_code      VARCHAR(255),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_jobs_status ON ai_jobs(status);

-- Risk flags — always requires human admin review (per spec §3.3)
CREATE TABLE IF NOT EXISTS ai_risk_flags (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    subject_type     VARCHAR(50) NOT NULL,
    subject_id       VARCHAR(255) NOT NULL,
    rule_version     VARCHAR(50) NOT NULL,
    reason_codes     TEXT[] NOT NULL,
    severity         VARCHAR(20) NOT NULL,
    status           VARCHAR(50) NOT NULL DEFAULT 'pending_review',
    reviewer_outcome VARCHAR(50),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_risk_flags_subject ON ai_risk_flags(subject_id, subject_type);
CREATE INDEX IF NOT EXISTS idx_risk_flags_status  ON ai_risk_flags(status);

-- Knowledge documents for RAG (per spec §6.3)
CREATE TABLE IF NOT EXISTS ai_knowledge_documents (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    source_key       VARCHAR(500) NOT NULL UNIQUE,
    title            VARCHAR(500) NOT NULL,
    language         VARCHAR(10) NOT NULL DEFAULT 'en',
    access_class     VARCHAR(50) NOT NULL DEFAULT 'customer',
    checksum         VARCHAR(128),
    ingestion_status VARCHAR(50) DEFAULT 'pending',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Knowledge chunks WITH pgvector embedding column
CREATE TABLE IF NOT EXISTS ai_knowledge_chunks (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    document_id  UUID NOT NULL REFERENCES ai_knowledge_documents(id) ON DELETE CASCADE,
    chunk_index  INTEGER NOT NULL,
    content      TEXT NOT NULL,
    embedding    vector(768),    -- nomic-embed-text produces 768-dim vectors
    language     VARCHAR(10) NOT NULL DEFAULT 'en',
    access_class VARCHAR(50) NOT NULL DEFAULT 'customer',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- IVFFlat index for fast approximate nearest-neighbour search
-- lists=100 is good for up to ~1M chunks
CREATE INDEX IF NOT EXISTS idx_chunks_embedding
    ON ai_knowledge_chunks
    USING ivfflat (embedding vector_cosine_ops)
    WITH (lists = 100);

CREATE INDEX IF NOT EXISTS idx_chunks_document  ON ai_knowledge_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_chunks_language  ON ai_knowledge_chunks(language);
CREATE INDEX IF NOT EXISTS idx_chunks_access    ON ai_knowledge_chunks(access_class);
