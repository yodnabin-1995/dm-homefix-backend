import uuid
from fastapi import APIRouter, Depends
from src.api.schemas.matching import MatchingRequest, MatchingResponse
from src.core.security import require_internal_key
from src.core.logging import get_logger
from src.modules.matching.ranker import rank_technicians

router = APIRouter(prefix="/matching", tags=["matching"])
logger = get_logger(__name__)


@router.post("/rank", response_model=MatchingResponse)
async def rank(request: MatchingRequest, _: str = Depends(require_internal_key)) -> MatchingResponse:
    if not request.request_id:
        request.request_id = str(uuid.uuid4())
    result = rank_technicians(request)
    logger.info("matching_rank", request_id=request.request_id, eligible=result.eligible_count, ranked=len(result.results))
    return result
