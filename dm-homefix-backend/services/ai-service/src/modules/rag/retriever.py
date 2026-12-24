"""
RAG Retriever — Phase 3 with real pgvector cosine similarity search.
Per spec §3.2: access_class filter prevents customers seeing admin content.
Falls back to keyword search when no embeddings available.
"""
from src.core.model_router import get_model_router
from src.integrations.postgres.client import get_pool
from src.core.logging import get_logger

logger = get_logger(__name__)


async def retrieve_chunks(
    query: str,
    language: str = "en",
    access_class: str = "customer",
    top_k: int = 3,
) -> list[dict]:
    """
    Embed query → cosine similarity search → return top_k relevant chunks.
    access_class filter enforced — customers never see admin content.
    """
    pool = await get_pool()
    router = get_model_router()

    if pool is None:
        return []

    # Embed the query
    vec, provider = await router.embed(query)

    if vec:
        try:
            async with pool.acquire() as conn:
                vec_str = f"[{','.join(str(v) for v in vec)}]"
                rows = await conn.fetch(
                    """
                    SELECT
                        c.content,
                        c.chunk_index,
                        d.title    AS document_title,
                        d.source_key,
                        1 - (c.embedding <=> $1::vector) AS relevance_score
                    FROM ai_knowledge_chunks c
                    JOIN ai_knowledge_documents d ON d.id = c.document_id
                    WHERE
                        d.ingestion_status = 'ingested'
                        AND c.language     = $2
                        AND c.access_class IN ('all', $3)
                        AND c.embedding    IS NOT NULL
                    ORDER BY c.embedding <=> $1::vector
                    LIMIT $4
                    """,
                    vec_str, language, access_class, top_k,
                )

                if rows:
                    chunks = [dict(r) for r in rows]
                    logger.info(
                        "rag_vector_search",
                        count=len(chunks),
                        language=language,
                        top_score=round(float(chunks[0]["relevance_score"]), 3) if chunks else 0,
                    )
                    return chunks

        except Exception as e:
            logger.warning("vector_search_failed", error=str(e))

    # Fallback: keyword search
    return await _keyword_search(query, language, access_class, top_k)


async def _keyword_search(
    query: str,
    language: str,
    access_class: str,
    top_k: int,
) -> list[dict]:
    """Keyword fallback when vectors unavailable."""
    pool = await get_pool()
    if pool is None:
        return []
    try:
        async with pool.acquire() as conn:
            # Search for any keyword from the query
            keywords = [w for w in query.split() if len(w) > 3][:3]
            if not keywords:
                return []

            pattern = f"%{'%'.join(keywords[:2])}%"
            rows = await conn.fetch(
                """
                SELECT
                    c.content,
                    c.chunk_index,
                    d.title    AS document_title,
                    d.source_key,
                    0.5        AS relevance_score
                FROM ai_knowledge_chunks c
                JOIN ai_knowledge_documents d ON d.id = c.document_id
                WHERE
                    d.ingestion_status = 'ingested'
                    AND c.language     = $1
                    AND c.access_class IN ('all', $2)
                    AND c.content ILIKE $3
                LIMIT $4
                """,
                language, access_class, pattern, top_k,
            )
            chunks = [dict(r) for r in rows]
            if chunks:
                logger.info("rag_keyword_fallback", count=len(chunks))
            return chunks
    except Exception as e:
        logger.warning("keyword_search_failed", error=str(e))
        return []
