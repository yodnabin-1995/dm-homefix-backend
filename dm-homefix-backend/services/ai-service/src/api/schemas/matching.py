from pydantic import BaseModel, Field
from typing import Literal


class CandidateTechnician(BaseModel):
    technician_id: str
    skills: list[str]
    verified: bool
    service_area_match: bool
    available: bool
    completion_rate: float = Field(ge=0.0, le=1.0)
    adjusted_rating: float = Field(ge=0.0, le=5.0)
    total_jobs: int = Field(ge=0, default=0)
    years_of_experience: int = Field(ge=0, default=0)
    trust_score: float | None = None


class LocationInput(BaseModel):
    latitude: float
    longitude: float


class MatchingConstraints(BaseModel):
    verified_only: bool = False
    max_results: int = Field(default=10, ge=1, le=50)


class MatchingRequest(BaseModel):
    request_id: str
    service_category_id: str
    location: LocationInput
    requested_at: str
    constraints: MatchingConstraints = Field(default_factory=MatchingConstraints)
    candidate_technicians: list[CandidateTechnician]


class RankedTechnician(BaseModel):
    technician_id: str
    score: float
    rank: int
    reason_codes: list[str]


class MatchingResponse(BaseModel):
    request_id: str
    ranking_version: str = "rules-v1"
    total_candidates: int
    eligible_count: int
    results: list[RankedTechnician]
