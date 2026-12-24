from pydantic import BaseModel, Field
from typing import Literal


class AssistantRequest(BaseModel):
    request_id: str
    question: str = Field(min_length=1, max_length=1000)
    language: Literal["en", "am"] = "en"
    user_role: Literal["CUSTOMER", "TECHNICIAN", "ADMIN"] = "CUSTOMER"


class SourceReference(BaseModel):
    document_title: str
    chunk_index: int
    relevance_score: float


class AssistantResponse(BaseModel):
    request_id: str
    answer: str
    language: str
    provider_used: str = "unknown"
    sources: list[SourceReference] = []
    escalate_to_support: bool = False
    escalation_reason: str | None = None
    fallback_used: bool = False
