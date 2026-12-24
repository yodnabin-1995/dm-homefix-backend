"""
POST /ai/v1/knowledge/ingest — ingest policy documents into pgvector.
Admin only. Per spec §3.2: preserve language, version, access classification.
"""
import uuid
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from typing import Literal
from src.core.security import require_internal_key
from src.core.logging import get_logger
from src.modules.rag.ingestion import ingest_document

router = APIRouter(prefix="/knowledge", tags=["knowledge"])
logger = get_logger(__name__)


class IngestRequest(BaseModel):
    request_id: str = ""
    source_key: str = Field(min_length=1, max_length=500)
    title: str = Field(min_length=1, max_length=500)
    content: str = Field(min_length=10)
    language: Literal["en", "am"] = "en"
    access_class: Literal["customer", "technician", "admin", "all"] = "customer"
    version: str = "1.0"


class IngestResponse(BaseModel):
    request_id: str
    status: str
    source_key: str
    chunks: int = 0
    embedded: int = 0
    message: str = ""


@router.post("/ingest", response_model=IngestResponse)
async def ingest(
    request: IngestRequest,
    _: str = Depends(require_internal_key),
) -> IngestResponse:
    """
    Ingest a policy document into the knowledge base.
    Chunks text, embeds with nomic-embed-text, stores in pgvector.
    Admin only — never ingest sensitive personal data.
    """
    if not request.request_id:
        request.request_id = str(uuid.uuid4())

    result = await ingest_document(
        source_key=request.source_key,
        title=request.title,
        content=request.content,
        language=request.language,
        access_class=request.access_class,
        version=request.version,
    )

    logger.info(
        "knowledge_ingested",
        request_id=request.request_id,
        source_key=request.source_key,
        status=result["status"],
    )

    return IngestResponse(
        request_id=request.request_id,
        status=result["status"],
        source_key=request.source_key,
        chunks=result.get("chunks", 0),
        embedded=result.get("embedded", 0),
        message=result.get("reason", ""),
    )
