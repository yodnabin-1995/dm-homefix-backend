"""Unit tests for technician ranker — per spec §14."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))

from src.api.schemas.matching import (
    CandidateTechnician, LocationInput, MatchingConstraints, MatchingRequest,
)
from src.modules.matching.ranker import rank_technicians


def _make(tech_id, verified=True, available=True, skills=None,
          area_match=True, completion=0.95, rating=4.5, jobs=20):
    return CandidateTechnician(
        technician_id=tech_id, skills=skills or ["electrical"],
        verified=verified, service_area_match=area_match, available=available,
        completion_rate=completion, adjusted_rating=rating, total_jobs=jobs,
    )


def _req(candidates, verified_only=False):
    return MatchingRequest(
        request_id="t-001", service_category_id="electrical",
        location=LocationInput(latitude=11.594, longitude=37.390),
        requested_at="2026-12-15T10:00:00Z",
        constraints=MatchingConstraints(verified_only=verified_only, max_results=10),
        candidate_technicians=candidates,
    )


def test_unverified_excluded_when_verified_only():
    r = rank_technicians(_req([_make("ok"), _make("no", verified=False)], verified_only=True))
    ids = [x.technician_id for x in r.results]
    assert "ok" in ids and "no" not in ids


def test_unavailable_excluded():
    r = rank_technicians(_req([_make("ok"), _make("na", available=False)]))
    assert all(x.technician_id != "na" for x in r.results)


def test_skill_match_boosts_score():
    r = rank_technicians(_req([_make("match"), _make("nomatch", skills=["plumbing"])]))
    scores = {x.technician_id: x.score for x in r.results}
    assert scores["match"] > scores["nomatch"]


def test_deterministic():
    c = [_make("a", rating=4.8, jobs=30), _make("b", rating=4.2, jobs=5)]
    assert [x.technician_id for x in rank_technicians(_req(c)).results] == \
           [x.technician_id for x in rank_technicians(_req(c)).results]


def test_reason_codes_present():
    r = rank_technicians(_req([_make("x")]))
    assert len(r.results[0].reason_codes) > 0


def test_max_results_respected():
    r = MatchingRequest(
        request_id="t-max", service_category_id="electrical",
        location=LocationInput(latitude=11.594, longitude=37.390),
        requested_at="2026-12-15T10:00:00Z",
        constraints=MatchingConstraints(max_results=3),
        candidate_technicians=[_make(f"t{i}") for i in range(10)],
    )
    assert len(rank_technicians(r).results) <= 3


def test_eligible_count():
    c = [_make("ok"), _make("nv", verified=False), _make("na", available=False)]
    r = rank_technicians(_req(c, verified_only=True))
    assert r.total_candidates == 3 and r.eligible_count == 1
