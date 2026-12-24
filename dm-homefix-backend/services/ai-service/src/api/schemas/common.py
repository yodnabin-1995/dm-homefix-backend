from pydantic import BaseModel, Field
from datetime import datetime


class HealthResponse(BaseModel):
    status: str
    service: str = "dm-homefix-ai-service"
    timestamp: datetime = Field(default_factory=datetime.utcnow)


class ReadinessResponse(BaseModel):
    status: str
    service: str = "dm-homefix-ai-service"
    checks: dict[str, bool]
    timestamp: datetime = Field(default_factory=datetime.utcnow)
