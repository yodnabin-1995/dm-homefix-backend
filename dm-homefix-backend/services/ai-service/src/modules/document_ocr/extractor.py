"""
Document OCR extraction — Phase 5.
Uses Tesseract for text extraction from verification documents.
Extracts: candidate name, issuer, qualification, cert number, dates.
Per spec §3.6: OCR never approves a technician. Admin must verify originals.
"""
import io
import re
from src.core.logging import get_logger
from src.integrations.postgres.client import get_pool

logger = get_logger(__name__)


def _extract_fields_from_text(text: str) -> dict:
    """
    Parse extracted text to find structured fields.
    Returns dict with confidence per field (0.0 - 1.0).
    All results are UNVERIFIED — admin must check originals.
    """
    fields = {}
    text_lower = text.lower()

    # Certificate/ID number pattern
    cert_patterns = [
        r'\b[A-Z]{2,4}[-/]?\d{4,10}\b',
        r'\bNo\.?\s*:?\s*([A-Z0-9/-]{5,20})\b',
        r'\bCertificate\s+(?:No|Number)\.?\s*:?\s*([A-Z0-9/-]+)\b',
    ]
    for pattern in cert_patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            fields["certificate_number"] = {
                "value": match.group(0).strip(),
                "confidence": 0.7,
            }
            break

    # Date patterns (issue/expiry)
    date_pattern = r'\b(\d{1,2}[/\-\.]\d{1,2}[/\-\.]\d{2,4})\b'
    dates = re.findall(date_pattern, text)
    if len(dates) >= 1:
        fields["issue_date"] = {"value": dates[0], "confidence": 0.6}
    if len(dates) >= 2:
        fields["expiry_date"] = {"value": dates[-1], "confidence": 0.6}

    # Name patterns
    name_patterns = [
        r'(?:Name|Issued to|Holder)[:\s]+([A-Za-z\s]{5,50})',
        r'(?:Mr|Ms|Mrs|Dr)\.?\s+([A-Za-z\s]{3,40})',
    ]
    for pattern in name_patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            fields["candidate_name"] = {
                "value": match.group(1).strip(),
                "confidence": 0.65,
            }
            break

    # Issuing organization
    org_patterns = [
        r'(?:Issued by|Authority|Organization|Institution)[:\s]+([A-Za-z\s&,.]{5,80})',
        r'(?:Ministry|University|College|Institute|Board)\s+(?:of\s+)?[A-Za-z\s]{3,50}',
    ]
    for pattern in org_patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            fields["issuing_organization"] = {
                "value": match.group(0).strip()[:80],
                "confidence": 0.6,
            }
            break

    # Qualification title
    qual_keywords = [
        "electrician", "plumber", "carpenter", "painter", "technician",
        "engineer", "certificate", "diploma", "degree", "license",
    ]
    for keyword in qual_keywords:
        if keyword in text_lower:
            # Extract surrounding context
            idx = text_lower.index(keyword)
            snippet = text[max(0, idx-20):idx+50].strip()
            fields["qualification_title"] = {
                "value": snippet,
                "confidence": 0.55,
            }
            break

    return fields


async def extract_document(object_key: str, job_id: str) -> dict:
    """
    Extract fields from a verification document stored in MinIO.
    Returns extracted fields with confidence scores.
    Low confidence fields require mandatory admin review.
    """
    logger.info("ocr_extract_start", object_key=object_key, job_id=job_id)

    try:
        # Try to import PIL and pytesseract
        from PIL import Image
        import pytesseract
    except ImportError:
        logger.warning("tesseract_not_installed", hint="pip install pillow pytesseract")
        return _stub_response(job_id, "tesseract_not_installed")

    try:
        # Fetch document from MinIO
        from src.integrations.object_storage.client import get_object_bytes
        file_bytes = await get_object_bytes(object_key)

        if not file_bytes:
            return _stub_response(job_id, "document_not_found")

        # Extract text with Tesseract
        image = Image.open(io.BytesIO(file_bytes))
        raw_text = pytesseract.image_to_string(image, lang="eng+amh")

        if not raw_text.strip():
            return {
                "job_id": job_id,
                "status": "low_quality",
                "extracted_fields": {},
                "raw_text_length": 0,
                "confidence": 0.0,
                "requires_admin_review": True,
                "note": "Document unreadable — image quality too low for OCR",
            }

        # Parse structured fields
        fields = _extract_fields_from_text(raw_text)
        avg_confidence = (
            sum(f["confidence"] for f in fields.values()) / len(fields)
            if fields else 0.0
        )

        # Update job status in DB
        await _update_job_status(job_id, "completed")

        logger.info(
            "ocr_extract_complete",
            job_id=job_id,
            fields_found=list(fields.keys()),
            avg_confidence=round(avg_confidence, 2),
        )

        return {
            "job_id": job_id,
            "status": "completed",
            "extracted_fields": fields,
            "raw_text_length": len(raw_text),
            "confidence": round(avg_confidence, 2),
            "requires_admin_review": True,  # Always True — OCR never approves
            "note": (
                "Fields extracted. Admin must verify against original document. "
                "OCR does not prove authenticity."
            ),
        }

    except Exception as e:
        logger.error("ocr_extract_failed", job_id=job_id, error=str(e))
        await _update_job_status(job_id, "failed", str(e))
        return _stub_response(job_id, f"extraction_error: {str(e)[:100]}")


def _stub_response(job_id: str, reason: str) -> dict:
    return {
        "job_id": job_id,
        "status": "pending",
        "extracted_fields": {},
        "confidence": 0.0,
        "requires_admin_review": True,
        "note": f"OCR pending: {reason}",
    }


async def _update_job_status(job_id: str, status: str, error: str | None = None) -> None:
    pool = await get_pool()
    if pool is None:
        return
    try:
        await pool.execute(
            "UPDATE ai_jobs SET status=$1, error_code=$2, completed_at=NOW() WHERE id=$3",
            status, error, job_id,
        )
    except Exception as e:
        logger.warning("job_status_update_failed", job_id=job_id, error=str(e))
