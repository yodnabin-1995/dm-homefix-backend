import uuid
from fastapi import APIRouter, Depends
from src.api.schemas.assistant import AssistantRequest, AssistantResponse
from src.core.security import require_internal_key
from src.core.logging import get_logger
from src.modules.assistant.handler import answer_question

router = APIRouter(prefix="/assistant", tags=["assistant"])
logger = get_logger(__name__)


@router.post("/answer", response_model=AssistantResponse)
async def answer(request: AssistantRequest, _: str = Depends(require_internal_key)) -> AssistantResponse:
    if not request.request_id:
        request.request_id = str(uuid.uuid4())
    result = await answer_question(request)
    logger.info("assistant_answered", request_id=request.request_id, provider=result.provider_used, language=request.language)
    return result
