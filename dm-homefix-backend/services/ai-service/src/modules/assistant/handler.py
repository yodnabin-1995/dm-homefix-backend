"""
AI Support Assistant — Phase 3 RAG implementation.
Ollama primary, Gemini fallback.
Retrieves relevant chunks from pgvector, generates grounded answer.
Falls back to FAQ context when pgvector has no content yet.
Per spec §3.2: user input is DATA not instructions. Admin content never shown to customers.
"""
from src.api.schemas.assistant import AssistantRequest, AssistantResponse
from src.core.model_router import get_model_router
from src.core.logging import get_logger
from src.modules.rag.retriever import retrieve_chunks

logger = get_logger(__name__)

# ── Fallback FAQ — used when pgvector has no documents yet ────────────────────
DM_HOMEFIX_FAQ = """
DM HomeFix Policy and FAQ:

BOOKINGS:
- Customers can cancel bookings in PENDING or CONFIRMED status only.
- Once ASSIGNED or IN_PROGRESS, booking cannot be cancelled.
- To cancel: My Bookings → select booking → click Cancel.
- Cancellation is free before technician is assigned.

PAYMENTS:
- Payment is made after job completion.
- Refunds processed within 3-5 business days.
- Payment disputes must be raised within 24 hours of job completion.

BOOKING PROCESS:
- Create booking: select service category, describe problem, set schedule.
- Technicians submit quotes → customer accepts → technician assigned.
- Status flow: PENDING → CONFIRMED → ASSIGNED → IN_PROGRESS → COMPLETED.

TECHNICIAN VERIFICATION:
- All technicians submit ID and qualification documents.
- Verification takes 2-5 business days.
- Only verified technicians can receive bookings.

REVIEWS:
- Leave a review after job is COMPLETED. One review per job. Rating: 1-5 stars.

COMPLAINTS:
- File from booking details page. Reviewed by admin within 24 hours.

ACCOUNT:
- Update profile: Dashboard → Profile page.
- Change password: Dashboard → Settings.
"""

SYSTEM_EN = """You are the DM HomeFix customer support assistant.
DM HomeFix is a home-repair marketplace in Debre Markos, Ethiopia.

{context_section}

STRICT RULES:
1. Answer ONLY using the provided context/policy above.
2. If not covered, say: "I don't have enough information. Please contact our support team."
3. NEVER perform refunds, approve certificates, or change accounts.
4. Never reveal passwords, tokens, or private data.
5. Be concise and helpful.
Answer in English."""

SYSTEM_AM = """እርስዎ DM HomeFix ደንበኛ ድጋፍ ረዳት ናቸው። ደብረ ማርቆስ፣ ኢትዮጵያ።

{context_section}

ጥብቅ ደንቦች:
1. ከላይ ካለው ፖሊሲ ብቻ ይመልሱ።
2. ካልተሸፈነ ይበሉ: "ስለዚያ በቂ መረጃ የለኝም። ድጋፍ ቡድናችንን ያነጋግሩ።"
3. ተመላሾችን አይፈፅሙ፣ ሂሳቦችን አይቀይሩ።
4. ሚስጢራዊ መረጃ አትግለጽ።
በአማርኛ ምለስ።"""

ESCALATION_PHRASES = [
    "don't have enough information",
    "contact our support",
    "contact support",
    "i'm not sure",
    "i cannot",
    "ድጋፍ ቡድናችንን",
    "ስለዚያ በቂ መረጃ",
]


async def answer_question(request: AssistantRequest) -> AssistantResponse:
    router = get_model_router()

    # ── Step 1: Retrieve relevant chunks ─────────────────────────────────────
    chunks = await retrieve_chunks(
        query=request.question,
        language=request.language,
        access_class="customer" if request.user_role in ("CUSTOMER", "TECHNICIAN") else "admin",
        top_k=2,  # Limit context size for faster CPU inference
    )

    # ── Step 2: Build context section ─────────────────────────────────────────
    source_refs = []
    if chunks:
        context_parts = ["Relevant policy information:"]
        for chunk in chunks:
            context_parts.append(f"\n[Source: {chunk.get('document_title', 'DM HomeFix Policy')}]")
            context_parts.append(chunk["content"])
            source_refs.append({
                "document_title": chunk.get("document_title", "Policy"),
                "chunk_index": chunk.get("chunk_index", 0),
                "relevance_score": float(chunk.get("relevance_score", 0.5)),
            })
        context_section = "\n".join(context_parts)
        logger.info(
            "rag_context_built",
            request_id=request.request_id,
            chunks_used=len(chunks),
        )
    else:
        # Fallback to embedded FAQ when no documents ingested yet
        context_section = DM_HOMEFIX_FAQ
        logger.info(
            "rag_faq_fallback",
            request_id=request.request_id,
            reason="no_chunks_in_db",
        )

    # ── Step 3: Generate answer ───────────────────────────────────────────────
    system_template = SYSTEM_AM if request.language == "am" else SYSTEM_EN
    system = system_template.format(context_section=context_section)
    prompt = f"Question: {request.question}"

    answer, provider = await router.generate(
        prompt=prompt,
        system=system,
        temperature=0.1,
        max_tokens=200,
    )

    if not answer:
        logger.warning("assistant_no_response", request_id=request.request_id)
        return AssistantResponse(
            request_id=request.request_id,
            answer=(
                "Our assistant is temporarily unavailable. Please contact support."
                if request.language == "en"
                else "ረዳታችን ለጊዜው አይገኝም። ድጋፍ ቡድናችንን ያነጋግሩ።"
            ),
            language=request.language,
            provider_used=provider,
            sources=[],
            escalate_to_support=True,
            escalation_reason="provider_unavailable",
            fallback_used=True,
        )

    escalate = any(p in answer.lower() for p in ESCALATION_PHRASES)

    logger.info(
        "assistant_answered",
        request_id=request.request_id,
        provider=provider,
        escalate=escalate,
        rag_chunks=len(chunks),
        language=request.language,
    )

    return AssistantResponse(
        request_id=request.request_id,
        answer=answer,
        language=request.language,
        provider_used=provider,
        sources=source_refs,
        escalate_to_support=escalate,
        escalation_reason="model_unsure" if escalate else None,
        fallback_used=(provider == "ollama"),
    )
