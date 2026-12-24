import uuid
from fastapi import APIRouter, Depends
from src.api.schemas.risk import RiskRequest, RiskResponse
from src.core.security import require_internal_key
from src.core.logging import get_logger
from src.modules.risk_detection.detector import analyze_risk

router = APIRouter(prefix="/risk", tags=["risk"])
logger = get_logger(__name__)


@router.post("/analyze", response_model=RiskResponse)
async def analyze(request: RiskRequest, _: str = Depends(require_internal_key)) -> RiskResponse:
    if not request.request_id:
        request.request_id = str(uuid.uuid4())
    result = analyze_risk(request)
    logger.info("risk_analyzed", request_id=request.request_id, flags=len(result.flags))
    return result
