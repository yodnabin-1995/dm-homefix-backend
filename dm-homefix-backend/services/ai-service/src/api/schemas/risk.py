from pydantic import BaseModel, Field
from typing import Literal


class RiskEvent(BaseModel):
    event_type: str
    occurred_at: str
    subject_id: str
    subject_type: Literal["account", "booking", "review", "payment"]
    metadata: dict = Field(default_factory=dict)


class RiskRequest(BaseModel):
    request_id: str
    events: list[RiskEvent]
    analysis_type: Literal["account_integrity", "booking_abuse", "review_manipulation"] = (
        "account_integrity"
    )


class RiskFlag(BaseModel):
    flag_id: str
    subject_id: str
    subject_type: str
    severity: Literal["low", "medium", "high", "critical"]
    reason_codes: list[str]
    evidence_references: list[str]
    rule_version: str
    requires_human_review: bool = True
    verdict: Literal["flag_for_review"] = "flag_for_review"


class RiskResponse(BaseModel):
    request_id: str
    flags: list[RiskFlag]
    analysis_version: str = "rules-v1"
