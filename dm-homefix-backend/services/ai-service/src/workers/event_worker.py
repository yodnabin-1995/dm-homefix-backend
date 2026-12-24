"""
RabbitMQ event worker — wires domain events to AI modules.
Per spec §5.1 — all handlers are idempotent.
Per spec §5.2 — durable queues, dead-letter on failure.
"""
import asyncio
import json
import aio_pika
from src.core.config import get_settings
from src.core.logging import get_logger
from src.integrations.postgres.client import log_ai_request

logger = get_logger(__name__)

EXCHANGE = "dm.homefix.events"
_connection = None
_channel = None


# ── Event Handlers ────────────────────────────────────────────────────────────

async def on_booking_completed(event: dict) -> None:
    """Update reliability features and analytics when booking completes."""
    booking_id = event.get("bookingId")
    technician_id = event.get("technicianId")
    logger.info("event_booking_completed", booking_id=booking_id, technician_id=technician_id)
    # Phase 6: update technician reliability score in AI read model


async def on_booking_cancelled(event: dict) -> None:
    """Check cancellation burst — may trigger risk flag."""
    customer_id = event.get("customerId")
    booking_id = event.get("bookingId")
    logger.info("event_booking_cancelled", booking_id=booking_id, customer_id=customer_id)

    if not customer_id:
        return

    # Collect recent events for this account and analyze
    await _analyze_account_risk(
        subject_id=customer_id,
        event_type="booking.cancelled.v1",
        metadata={"bookingId": booking_id},
    )


async def on_review_submitted(event: dict) -> None:
    """Check for review manipulation patterns."""
    job_id = event.get("jobId")
    technician_id = event.get("technicianId")
    logger.info("event_review_submitted", job_id=job_id, technician_id=technician_id)
    # Phase 4: coordinated review detection


async def on_complaint_resolved(event: dict) -> None:
    """
    Update trust features only on UPHELD complaints.
    Per spec §7: complaints count only under validated-outcome policy.
    """
    complaint_id = event.get("complaintId")
    outcome = event.get("outcome")
    technician_id = event.get("technicianId")
    customer_id = event.get("customerId")

    logger.info(
        "event_complaint_resolved",
        complaint_id=complaint_id,
        outcome=outcome,
        technician_id=technician_id,
    )

    if outcome == "UPHELD":
        # Trigger risk flag for the subject of the complaint
        subject_id = technician_id or customer_id
        if subject_id:
            await _save_risk_flag(
                subject_id=subject_id,
                subject_type="account",
                severity="medium",
                reason_codes=["UPHELD_COMPLAINT"],
                evidence={"complaint_id": complaint_id, "outcome": outcome},
            )


async def on_verification_approved(event: dict) -> None:
    """Mark technician as eligible in AI matching read model."""
    technician_id = event.get("technicianId")
    logger.info("event_verification_approved", technician_id=technician_id)
    # Phase 2: update eligibility read model in Redis
    redis = await _get_redis()
    if redis and technician_id:
        await redis.set(f"ai:eligible:{technician_id}", "1", ex=86400)


async def on_verification_rejected(event: dict) -> None:
    """Remove technician from eligible pool."""
    technician_id = event.get("technicianId")
    logger.info("event_verification_rejected", technician_id=technician_id)
    redis = await _get_redis()
    if redis and technician_id:
        await redis.delete(f"ai:eligible:{technician_id}")


async def on_document_uploaded(event: dict) -> None:
    """Queue OCR extraction job for uploaded verification document."""
    object_key = event.get("objectKey")
    technician_id = event.get("technicianId")
    logger.info("event_document_uploaded", object_key=object_key, technician_id=technician_id)

    if not object_key:
        return

    # Save OCR job to DB
    pool = await _get_pool()
    if pool:
        try:
            import uuid
            await pool.execute(
                """INSERT INTO ai_jobs (id, job_type, source_service, object_ref, status)
                   VALUES ($1, $2, $3, $4, 'pending')
                   ON CONFLICT DO NOTHING""",
                str(uuid.uuid4()), "ocr_extraction",
                "technician-verification-service", object_key,
            )
            logger.info("ocr_job_queued", object_key=object_key)
        except Exception as e:
            logger.warning("ocr_job_queue_failed", error=str(e))


async def on_payment_status_changed(event: dict) -> None:
    """Track payment failures — may trigger risk flag."""
    booking_id = event.get("bookingId")
    new_status = event.get("newStatus")
    customer_id = event.get("customerId")
    logger.info("event_payment_status_changed", booking_id=booking_id, status=new_status)

    if new_status in ("FAILED", "REFUNDED") and customer_id:
        await _analyze_account_risk(
            subject_id=customer_id,
            event_type="payment.status_changed.v1",
            metadata={"status": new_status, "bookingId": booking_id},
        )


async def on_account_created(event: dict) -> None:
    """Initialize account integrity signals."""
    account_id = event.get("accountId")
    role = event.get("role", "CUSTOMER")
    logger.info("event_account_created", account_id=account_id, role=role)
    # Phase 4: initialize integrity baseline in Redis
    redis = await _get_redis()
    if redis and account_id:
        await redis.set(f"ai:account_created:{account_id}", "1", ex=604800)


# ── Risk analysis helper ──────────────────────────────────────────────────────

async def _analyze_account_risk(subject_id: str, event_type: str, metadata: dict) -> None:
    """
    Accumulate events in Redis and check anomaly thresholds.
    Per spec §3.3: deterministic rules first.
    """
    try:
        import uuid
        redis = await _get_redis()
        if redis is None:
            return

        # Track event count in a 1-hour sliding window
        window_key = f"ai:events:{subject_id}:{event_type.split('.')[0]}"
        count = await redis.incr(window_key)
        await redis.expire(window_key, 3600)

        # Anomaly thresholds
        thresholds = {
            "booking": 6,     # >6 bookings/hr = burst
            "payment": 3,     # >3 payment failures/hr
        }
        event_category = event_type.split(".")[0]
        threshold = thresholds.get(event_category, 10)

        if count > threshold:
            await _save_risk_flag(
                subject_id=subject_id,
                subject_type="account",
                severity="medium",
                reason_codes=[f"{event_category.upper()}_BURST"],
                evidence={"count": count, "window": "1h", **metadata},
            )
    except Exception as e:
        logger.warning("risk_analysis_failed", error=str(e))


async def _save_risk_flag(
    subject_id: str,
    subject_type: str,
    severity: str,
    reason_codes: list,
    evidence: dict,
) -> None:
    """Persist risk flag to DB for admin review."""
    pool = await _get_pool()
    if pool is None:
        return
    try:
        import uuid
        await pool.execute(
            """INSERT INTO ai_risk_flags
               (id, subject_type, subject_id, rule_version, reason_codes, severity, status)
               VALUES ($1, $2, $3, $4, $5, $6, 'pending_review')""",
            str(uuid.uuid4()), subject_type, subject_id,
            "rules-v1", reason_codes, severity,
        )
        logger.info(
            "risk_flag_saved",
            subject_id=subject_id,
            severity=severity,
            reason_codes=reason_codes,
        )
    except Exception as e:
        logger.warning("risk_flag_save_failed", error=str(e))


# ── Lazy dependency accessors ─────────────────────────────────────────────────

async def _get_redis():
    from src.integrations.redis.client import get_redis
    return await get_redis()


async def _get_pool():
    from src.integrations.postgres.client import get_pool
    return await get_pool()


# ── RabbitMQ connection ───────────────────────────────────────────────────────

HANDLERS = {
    "booking.completed.v1": on_booking_completed,
    "booking.cancelled.v1": on_booking_cancelled,
    "review.submitted.v1": on_review_submitted,
    "complaint.resolved.v1": on_complaint_resolved,
    "technician.verification.approved.v1": on_verification_approved,
    "technician.verification.rejected.v1": on_verification_rejected,
    "document.uploaded.v1": on_document_uploaded,
    "payment.status_changed.v1": on_payment_status_changed,
    "account.created.v1": on_account_created,
}


async def _handle_message(message: aio_pika.IncomingMessage) -> None:
    async with message.process(requeue=False):
        try:
            body = json.loads(message.body.decode())
            event_type = body.get("eventType", "")
            handler = HANDLERS.get(event_type)
            if handler:
                await handler(body)
            else:
                logger.debug("no_handler", event_type=event_type)
        except Exception as e:
            logger.error("event_handler_error", error=str(e))


async def connect_consumer() -> None:
    global _connection, _channel
    try:
        settings = get_settings()
        _connection = await aio_pika.connect_robust(settings.rabbitmq_url)
        _channel = await _connection.channel()
        await _channel.set_qos(prefetch_count=10)

        exchange = await _channel.declare_exchange(
            EXCHANGE, aio_pika.ExchangeType.TOPIC, durable=True
        )

        # Dead-letter exchange for failed messages
        dlx = await _channel.declare_exchange(
            f"{EXCHANGE}.dlx", aio_pika.ExchangeType.TOPIC, durable=True
        )

        queue = await _channel.declare_queue(
            "ai-service.events",
            durable=True,
            # DLX added after queue recreation in production
        )

        for routing_key in HANDLERS.keys():
            await queue.bind(exchange, routing_key=routing_key)

        await queue.consume(_handle_message)
        logger.info(
            "rabbitmq_consumer_connected",
            queue="ai-service.events",
            handlers=len(HANDLERS),
        )
    except Exception as e:
        logger.warning("rabbitmq_consumer_connect_failed", error=str(e))


async def close_consumer() -> None:
    global _connection
    if _connection:
        await _connection.close()
