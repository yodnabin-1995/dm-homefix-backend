"""
POST /ai/v1/documents/extract — OCR extraction (Phase 5 stub).
Per spec §3.6: OCR never approves a technician. Admin must verify originals.
"""
import uuid
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from src.core.security import require_internal_key
from src.core.logging import get_logger
from src.modules.document_ocr.extractor import extract_document

router = APIRouter(prefix="/documents", tags=["documents"])
logger = get_logger(__name__)


class ExtractRequest(BaseModel):
    request_id: str = ""
    object_key: str         # MinIO/S3 object key — never raw file content
    document_type: str = "certificate"
    source_service: str = "technician-verification-service"


class ExtractResponse(BaseModel):
    request_id: str
    job_id: str
    status: str
    extracted_fields: dict
    confidence: float
    requires_admin_review: bool = True
    note: str = ""


@router.post("/extract", response_model=ExtractResponse)
async def extract(
    request: ExtractRequest,
    _: str = Depends(require_internal_key),
) -> ExtractResponse:
    """
    Queue an OCR extraction job for a verification document.
    Returns job_id — caller polls for completion.
    OCR NEVER approves a technician — admin must review originals.
    Phase 5: full pipeline coming. Currently returns pending stub.
    """
    if not request.request_id:
        request.request_id = str(uuid.uuid4())
    job_id = str(uuid.uuid4())

    result = await extract_document(request.object_key, job_id)

    logger.info(
        "ocr_extract_queued",
        request_id=request.request_id,
        job_id=job_id,
        object_key=request.object_key,
    )

    return ExtractResponse(
        request_id=request.request_id,
        job_id=job_id,
        status=result["status"],
        extracted_fields=result["extracted_fields"],
        confidence=result["confidence"],
        requires_admin_review=result["requires_admin_review"],
        note=result["note"],
    )
