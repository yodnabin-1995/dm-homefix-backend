"""
POST /ai/v1/recommendations — service/technician recommendations (Phase 6 stub).
Per spec §3.4: never imply a technician is qualified unless verification supports it.
"""
import uuid
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from src.core.security import require_internal_key
from src.core.logging import get_logger
from src.modules.recommendations.engine import recommend

router = APIRouter(prefix="/recommendations", tags=["recommendations"])
logger = get_logger(__name__)


class RecommendationRequest(BaseModel):
    request_id: str = ""
    service_category: str
    location: dict
    user_role: str = "CUSTOMER"


class RecommendationResponse(BaseModel):
    request_id: str
    related_categories: list[str]
    popular_in_area: list[dict]
    matching_technicians: list[dict]
    recommendation_version: str
    note: str = ""


@router.post("", response_model=RecommendationResponse)
async def get_recommendations(
    request: RecommendationRequest,
    _: str = Depends(require_internal_key),
) -> RecommendationResponse:
    """
    Get service and technician recommendations.
    Phase 6: ML recommendations. Currently returns rule-based stubs.
    """
    if not request.request_id:
        request.request_id = str(uuid.uuid4())

    result = await recommend(request.service_category, request.location, request.user_role)

    logger.info("recommendations_returned", request_id=request.request_id,
                category=request.service_category)

    return RecommendationResponse(
        request_id=request.request_id,
        related_categories=result["related_categories"],
        popular_in_area=result["popular_in_area"],
        matching_technicians=result["matching_technicians"],
        recommendation_version=result["recommendation_version"],
        note=result.get("note", ""),
    )
