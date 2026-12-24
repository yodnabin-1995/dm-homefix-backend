"""Unit tests for risk detector — per spec §14."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))

from src.api.schemas.risk import RiskRequest, RiskEvent
from src.modules.risk_detection.detector import analyze_risk


def _ev(event_type, subject_id="acct-001", metadata=None):
    return RiskEvent(
        event_type=event_type, occurred_at="2026-12-15T10:00:00Z",
        subject_id=subject_id, subject_type="account", metadata=metadata or {},
    )


def test_booking_burst_flag():
    r = RiskRequest(request_id="r-001", events=[_ev("booking.created.v1") for _ in range(6)])
    result = analyze_risk(r)
    codes = [c for f in result.flags for c in f.reason_codes]
    assert "BOOKING_BURST" in codes


def test_normal_activity_no_flags():
    r = RiskRequest(request_id="r-002", events=[_ev("booking.created.v1"), _ev("booking.completed.v1")])
    assert len(analyze_risk(r).flags) == 0


def test_flags_require_human_review():
    r = RiskRequest(request_id="r-003", events=[_ev("booking.created.v1") for _ in range(6)])
    for flag in analyze_risk(r).flags:
        assert flag.requires_human_review is True
        assert flag.verdict == "flag_for_review"


def test_payment_failures_flag():
    r = RiskRequest(request_id="r-004", events=[
        _ev("payment.status_changed.v1", metadata={"status": "FAILED"}) for _ in range(3)
    ])
    codes = [c for f in analyze_risk(r).flags for c in f.reason_codes]
    assert "REPEATED_PAYMENT_FAILURES" in codes


def test_repeated_cancellations_flag():
    r = RiskRequest(request_id="r-005", events=[_ev("booking.cancelled.v1") for _ in range(4)])
    codes = [c for f in analyze_risk(r).flags for c in f.reason_codes]
    assert "REPEATED_CANCELLATIONS" in codes
