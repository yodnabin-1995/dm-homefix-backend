"""
Fraud and abuse detection — deterministic rules first.
A flag is NOT a verdict. All flags require human admin review.
Per spec §3.3 — AI must not decide guilt or suspend users.
"""
import uuid
from src.api.schemas.risk import RiskRequest, RiskResponse, RiskFlag

RULE_VERSION = "rules-v1"


def analyze_risk(request: RiskRequest) -> RiskResponse:
    flags: list[RiskFlag] = []
    events = request.events
    subject_id = events[0].subject_id if events else "unknown"

    booking_events = [e for e in events if "booking" in e.event_type.lower()]
    if len(booking_events) > 5:
        flags.append(RiskFlag(
            flag_id=str(uuid.uuid4()), subject_id=subject_id, subject_type="account",
            severity="medium", reason_codes=["BOOKING_BURST"],
            evidence_references=[e.event_type for e in booking_events[:5]],
            rule_version=RULE_VERSION,
        ))

    cancellations = [e for e in events if "cancelled" in e.event_type.lower()]
    if len(cancellations) > 3:
        flags.append(RiskFlag(
            flag_id=str(uuid.uuid4()), subject_id=subject_id, subject_type="account",
            severity="low", reason_codes=["REPEATED_CANCELLATIONS"],
            evidence_references=[e.event_type for e in cancellations],
            rule_version=RULE_VERSION,
        ))

    payment_failures = [
        e for e in events
        if "payment" in e.event_type.lower()
        and e.metadata.get("status") in ("FAILED", "REFUNDED")
    ]
    if len(payment_failures) > 2:
        flags.append(RiskFlag(
            flag_id=str(uuid.uuid4()), subject_id=subject_id, subject_type="account",
            severity="medium", reason_codes=["REPEATED_PAYMENT_FAILURES"],
            evidence_references=[e.event_type for e in payment_failures],
            rule_version=RULE_VERSION,
        ))

    return RiskResponse(request_id=request.request_id, flags=flags)
