"""
Recommendation engine — Phase 6.
Transparent rules-based recommendations first.
Per spec §3.4: never imply a technician is qualified unless verification supports it.
"""
from src.core.logging import get_logger
from src.integrations.business_services.client import get_business_client

logger = get_logger(__name__)

# Service category relationships — rule-based
RELATED_CATEGORIES: dict[str, list[str]] = {
    "electrical":       ["ac-repair", "appliance-repair"],
    "plumbing":         ["cleaning", "masonry"],
    "carpentry":        ["painting", "masonry"],
    "cleaning":         ["painting"],
    "ac-repair":        ["electrical", "appliance-repair"],
    "appliance-repair": ["electrical", "ac-repair"],
    "painting":         ["carpentry", "cleaning"],
    "masonry":          ["carpentry", "plumbing"],
    "welding":          ["carpentry"],
}

# Popular services in Debre Markos (aggregate counts — updated manually until analytics live)
POPULAR_IN_AREA: list[str] = [
    "electrical",
    "plumbing",
    "painting",
    "carpentry",
    "cleaning",
]


async def recommend(
    service_category: str,
    location: dict,
    user_role: str = "CUSTOMER",
) -> dict:
    """
    Return rule-based recommendations.
    Phase 6 upgrade: replace with collaborative filtering after data accumulates.
    """
    cat_lower = service_category.lower()
    related = RELATED_CATEGORIES.get(cat_lower, [])

    # Popular services — exclude the requested one
    popular = [s for s in POPULAR_IN_AREA if s != cat_lower][:4]

    logger.info(
        "recommendations_generated",
        category=service_category,
        related_count=len(related),
    )

    return {
        "related_categories": related,
        "popular_in_area": popular,
        "matching_technicians": [],  # Phase 6: populate from matching service
        "recommendation_version": "rules-v1",
        "note": (
            "Recommendations based on service category relationships and "
            "aggregate local popularity. ML recommendations available in Phase 6."
        ),
    }
