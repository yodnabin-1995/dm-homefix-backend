"""
Transparent rules-based technician ranker.
Weights per spec §3.1:
  Skill match:          30%
  Service area:         20%
  Availability:         15%
  Verification:         15%
  Reliability:          10%
  Bayesian rating:      10%
"""
from src.api.schemas.matching import (
    CandidateTechnician, MatchingRequest, MatchingResponse, RankedTechnician,
)


def _score(tech: CandidateTechnician, request: MatchingRequest) -> tuple[float, list[str]]:
    score = 0.0
    reasons: list[str] = []
    cat = request.service_category_id.lower()

    if any(cat in s.lower() or s.lower() in cat for s in tech.skills):
        score += 30.0; reasons.append("SKILL_MATCH")
    if tech.service_area_match:
        score += 20.0; reasons.append("IN_SERVICE_AREA")
    if tech.available:
        score += 15.0; reasons.append("AVAILABLE_FOR_REQUEST")
    if tech.verified:
        score += 15.0; reasons.append("VERIFIED_TECHNICIAN")

    # Reliability
    if tech.completion_rate >= 0.95:
        score += 10.0; reasons.append("STRONG_COMPLETION_HISTORY")
    elif tech.completion_rate >= 0.80:
        score += 5.0

    # Bayesian-adjusted rating (m=5, platform_avg=4.0)
    v, m, avg_p = tech.total_jobs, 5, 4.0
    bayesian = (v / (v + m)) * tech.adjusted_rating + (m / (v + m)) * avg_p
    if bayesian >= 4.5:
        score += 10.0; reasons.append("HIGH_RATING")
    elif bayesian >= 4.0:
        score += 7.0
    elif bayesian >= 3.5:
        score += 4.0

    if tech.years_of_experience >= 5:
        score = min(100.0, score + 2.0); reasons.append("EXPERIENCED_TECHNICIAN")
    if tech.trust_score and tech.trust_score >= 90:
        score = min(100.0, score + 1.0)

    return round(score, 2), reasons


def rank_technicians(request: MatchingRequest) -> MatchingResponse:
    # Hard filters first
    eligible = [
        t for t in request.candidate_technicians
        if t.available
        and (not request.constraints.verified_only or t.verified)
    ]

    scored = sorted(
        [(_score(t, request), t) for t in eligible],
        key=lambda x: x[0][0], reverse=True,
    )

    results = [
        RankedTechnician(
            technician_id=t.technician_id,
            score=score,
            rank=i + 1,
            reason_codes=reasons,
        )
        for i, ((score, reasons), t) in enumerate(scored[: request.constraints.max_results])
    ]

    return MatchingResponse(
        request_id=request.request_id,
        ranking_version="rules-v1",
        total_candidates=len(request.candidate_technicians),
        eligible_count=len(eligible),
        results=results,
    )
