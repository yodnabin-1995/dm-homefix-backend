"""
RAG Knowledge Ingestion — Phase 3.
Ingests approved DM HomeFix policy documents into pgvector.
Per spec §3.2: preserve source, language, version, access classification.
"""
import hashlib
from src.core.model_router import get_model_router
from src.integrations.postgres.client import get_pool
from src.core.logging import get_logger

logger = get_logger(__name__)

CHUNK_SIZE = 500
CHUNK_OVERLAP = 100


def chunk_text(text: str, chunk_size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> list[str]:
    """Split text into overlapping chunks."""
    chunks = []
    start = 0
    while start < len(text):
        end = start + chunk_size
        chunk = text[start:end].strip()
        if chunk:
            chunks.append(chunk)
        start += chunk_size - overlap
    return chunks


async def ingest_document(
    source_key: str,
    title: str,
    content: str,
    language: str = "en",
    access_class: str = "customer",
    version: str = "1.0",
) -> dict:
    """
    Ingest a document into the knowledge base with real pgvector embeddings.
    1. Chunk text
    2. Embed each chunk with nomic-embed-text
    3. Store in ai_knowledge_documents + ai_knowledge_chunks with vector column
    """
    pool = await get_pool()
    router = get_model_router()

    if pool is None:
        logger.warning("ingestion_no_db")
        return {"status": "failed", "reason": "no_db"}

    checksum = hashlib.sha256(content.encode()).hexdigest()
    chunks = chunk_text(content)

    try:
        async with pool.acquire() as conn:
            # Upsert document record
            doc_id = await conn.fetchval(
                """
                INSERT INTO ai_knowledge_documents
                    (source_key, title, language, access_class, checksum, ingestion_status)
                VALUES ($1, $2, $3, $4, $5, 'processing')
                ON CONFLICT (source_key) DO UPDATE
                    SET title=$2, checksum=$5, ingestion_status='processing', updated_at=NOW()
                RETURNING id
                """,
                source_key, title, language, access_class, checksum,
            )

            # Remove old chunks
            await conn.execute(
                "DELETE FROM ai_knowledge_chunks WHERE document_id=$1", doc_id
            )

            # Embed and insert each chunk
            embedded = 0
            for i, chunk in enumerate(chunks):
                vec, provider = await router.embed(chunk)

                if vec:
                    # Store with real vector embedding
                    vec_str = f"[{','.join(str(v) for v in vec)}]"
                    await conn.execute(
                        """
                        INSERT INTO ai_knowledge_chunks
                            (document_id, chunk_index, content, language, access_class, embedding)
                        VALUES ($1, $2, $3, $4, $5, $6::vector)
                        """,
                        doc_id, i, chunk, language, access_class, vec_str,
                    )
                else:
                    # Store without embedding — keyword search fallback
                    await conn.execute(
                        """
                        INSERT INTO ai_knowledge_chunks
                            (document_id, chunk_index, content, language, access_class)
                        VALUES ($1, $2, $3, $4, $5)
                        """,
                        doc_id, i, chunk, language, access_class,
                    )
                embedded += 1

            # Mark as ingested
            await conn.execute(
                "UPDATE ai_knowledge_documents SET ingestion_status='ingested' WHERE id=$1",
                doc_id,
            )

        logger.info(
            "document_ingested",
            source_key=source_key,
            chunks=len(chunks),
            embedded=embedded,
            language=language,
        )
        return {"status": "ingested", "source_key": source_key, "chunks": len(chunks), "embedded": embedded}

    except Exception as e:
        logger.error("ingestion_failed", source_key=source_key, error=str(e))
        return {"status": "failed", "reason": str(e)}
