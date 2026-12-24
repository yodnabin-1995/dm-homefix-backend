"""
HTTP client to call NestJS business services.
Per spec §6.1 — AI integrates through APIs, never direct DB access.
All calls use the internal service key for auth.
"""
from __future__ import annotations
import httpx
from src.core.config import get_settings
from src.core.logging import get_logger

logger = get_logger(__name__)


class BusinessServiceClient:
    """Thin HTTP client for calling NestJS microservices."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self._headers = {"x-internal-service": self.settings.internal_service_key}

    async def get_technician_profile(self, technician_id: str) -> dict | None:
        """Fetch verified technician profile from account-service."""
        url = f"{self.settings.account_service_url}/api/v1/technicians/{technician_id}"
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                r = await client.get(url, headers=self._headers)
                return r.json() if r.status_code == 200 else None
        except Exception as e:
            logger.warning("get_technician_profile_failed", id=technician_id, error=str(e))
            return None

    async def get_booking(self, booking_id: str) -> dict | None:
        """Fetch booking from booking-service internal endpoint."""
        url = f"{self.settings.booking_service_url}/api/v1/bookings/{booking_id}/internal"
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                r = await client.get(url, headers=self._headers)
                return r.json() if r.status_code == 200 else None
        except Exception as e:
            logger.warning("get_booking_failed", id=booking_id, error=str(e))
            return None

    async def get_technician_reviews(self, technician_id: str) -> list[dict]:
        """Fetch reviews for a technician from review-service."""
        url = f"{self.settings.review_service_url}/api/v1/reviews/technician/{technician_id}"
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                r = await client.get(url, headers=self._headers)
                return r.json() if r.status_code == 200 else []
        except Exception as e:
            logger.warning("get_reviews_failed", id=technician_id, error=str(e))
            return []


_client: BusinessServiceClient | None = None


def get_business_client() -> BusinessServiceClient:
    global _client
    if _client is None:
        _client = BusinessServiceClient()
    return _client
