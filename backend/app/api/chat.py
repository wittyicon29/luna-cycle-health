import logging
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..core.config import settings
from ..core.database import get_db
from ..core.limiter import limiter
from ..models.models import User, Period, Questionnaire, Analysis, ChatMessage
from ..schemas.schemas import ChatMessageResponse, ChatRequest, ChatResponse
from ..services import ai_safety
from ..services.chat_prompts import health_user_message, system_prompt_for, trim_history
from ..services.language import HINDI_MAX_TOKENS
from ..services.llm_service import llm_service
from ..services.prediction_service import predict_next_period, get_cycle_summary
from .auth import get_current_user
from .billing import require_plan

logger = logging.getLogger(__name__)

IST = ZoneInfo("Asia/Kolkata")


def chat_daily_limit_for(user: User) -> int:
    """Messages per IST day. A seam so paid plans can raise it later."""
    return settings.CHAT_DAILY_LIMIT


def messages_sent_today(db: Session, user_id: UUID) -> int:
    start_ist = datetime.now(IST).replace(hour=0, minute=0, second=0, microsecond=0)
    start_utc = start_ist.astimezone(timezone.utc).replace(tzinfo=None)
    return db.query(ChatMessage).filter(
        ChatMessage.user_id == user_id,
        ChatMessage.role == "user",
        ChatMessage.created_at >= start_utc,
    ).count()


def bmi_from(demographic) -> Optional[float]:
    """BMI from the stored weight and height. The questionnaire stores weight_kg and height_cm
    but no "bmi" key, so reading "bmi" always gave N/A."""
    try:
        weight, height = float(demographic["weight_kg"]), float(demographic["height_cm"])
    except (KeyError, TypeError, ValueError):
        return None
    if weight <= 0 or height <= 0:
        return None
    return round(weight / ((height / 100) ** 2), 1)


def build_health_context(db: Session, user: User) -> str:
    """What the app knows about the user, as the text block health mode is grounded in."""
    context = ""

    periods = db.query(Period).filter(
        Period.user_id == user.id
    ).order_by(Period.start_date.desc()).limit(6).all()

    questionnaire = db.query(Questionnaire).filter(
        Questionnaire.user_id == user.id
    ).order_by(Questionnaire.created_at.desc()).first()

    latest_analysis = db.query(Analysis).filter(
        Analysis.user_id == user.id
    ).order_by(Analysis.created_at.desc()).first()

    if periods:
        stats = get_cycle_summary(periods)
        prediction = predict_next_period(periods, user.default_cycle_length)

        context += "\nUSER'S CYCLE DATA:\n"
        context += f"- Average cycle length: {stats.get('avg_cycle_length', 'N/A')} days\n"
        context += f"- Cycle regularity: {stats.get('std_deviation', 'N/A')} days variation\n"
        score = stats.get('health_score')
        context += f"- Health score: {f'{score}/100' if score is not None else 'not enough data yet'}\n"
        context += f"- Next period predicted: {prediction.get('predicted_next_period', 'N/A')}\n"
        context += f"- Total cycles tracked: {stats.get('total_cycles', 0)}\n"

    if questionnaire:
        qdata = questionnaire.responses
        context += "\nUSER'S HEALTH PROFILE:\n"
        if 'basic_demographic' in qdata:
            context += f"- Age: {qdata['basic_demographic'].get('age', 'N/A')}\n"
            bmi = bmi_from(qdata['basic_demographic'])
            if bmi is not None:
                context += f"- BMI: {bmi}\n"
        if 'pain_symptoms' in qdata:
            context += f"- Pain severity: {qdata['pain_symptoms'].get('pain_severity', 'N/A')}/10\n"
        if 'pms_symptoms' in qdata:
            context += f"- PMS affects daily life: {qdata['pms_symptoms'].get('interferes_with_daily_activities', False)}\n"

    if latest_analysis:
        context += "\nLATEST MEDICAL ANALYSIS:\n"
        if latest_analysis.health_insights:
            context += f"- Health insights: {', '.join(latest_analysis.health_insights[:2])}\n"
        if latest_analysis.risk_flags:
            context += f"- Risk flags: {', '.join(latest_analysis.risk_flags)}\n"
        if latest_analysis.cycle_health_score:
            context += f"- Cycle health score: {latest_analysis.cycle_health_score}/100\n"

    return context


# A crisis-hit session may go past the daily limit, but never past this many times the limit.
CRISIS_FOLLOWUP_CEILING_FACTOR = 3

DEVANAGARI = re.compile("[\u0900-\u097f]")


def session_had_crisis_today(db: Session, user_id: UUID, session_id: str) -> bool:
    """True when one of this user's messages in this session, sent today (IST), trips the crisis check."""
    start_ist = datetime.now(IST).replace(hour=0, minute=0, second=0, microsecond=0)
    start_utc = start_ist.astimezone(timezone.utc).replace(tzinfo=None)
    rows = db.query(ChatMessage.content).filter(
        ChatMessage.user_id == user_id,
        ChatMessage.session_id == session_id,
        ChatMessage.role == "user",
        ChatMessage.created_at >= start_utc,
    ).all()
    return any(ai_safety.detect_crisis(content) for (content,) in rows)


def recent_session_rows(db: Session, user_id: UUID, session_id: str, max_turns: int) -> List[Tuple[str, str]]:
    """(role, content) of the newest messages of this user's session, oldest first."""
    rows = db.query(ChatMessage).filter(
        ChatMessage.user_id == user_id,
        ChatMessage.session_id == session_id,
    ).order_by(ChatMessage.created_at.desc()).limit(max_turns * 2).all()
    return [(m.role, m.content) for m in reversed(rows)]


async def checked_completion(messages, question: str, fallback: Optional[str], **extra) -> Optional[str]:
    """Ask the model, run the output check on its reply, regenerate once, then fall back.

    Raises whatever the first model call raises (the caller decides what an outage means). After
    that it always returns text: the first reply if it passes ai_safety.check_output, otherwise a
    second reply written with CORRECTIVE_INSTRUCTION added to the system prompt, otherwise
    `fallback` (also when the second call fails). Only the kind of violation is logged.
    """
    answer = await llm_service.chat_completion(messages, **extra)
    violation = ai_safety.check_output(answer, question)
    if violation is None:
        return answer
    logger.warning("Chat reply blocked by the output check: %s", violation)

    corrected = [
        {"role": "system", "content": messages[0]["content"] + "\n\n" + ai_safety.CORRECTIVE_INSTRUCTION},
        *messages[1:],
    ]
    try:
        answer = await llm_service.chat_completion(corrected, **extra)
    except Exception as exc:
        logger.error("Chat LLM call failed: %s", type(exc).__name__)
        return fallback
    violation = ai_safety.check_output(answer, question)
    if violation is None:
        return answer
    logger.warning("Regenerated chat reply blocked by the output check: %s", violation)
    return fallback


router = APIRouter(prefix="/chat", tags=["Chat"])

@router.get("/history", response_model=List[ChatMessageResponse])
def get_chat_history(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    messages = db.query(ChatMessage).filter(
        ChatMessage.user_id == current_user.id
    ).order_by(ChatMessage.created_at.asc()).all()
    return messages

@router.post("/ask", response_model=ChatResponse)
@limiter.limit(settings.CHAT_RATE_LIMIT)
async def ask_question(
    request: Request,
    payload: ChatRequest,
    current_user: User = Depends(require_plan("ai")),  # consent first, then plan
    db: Session = Depends(get_db)
):
    """One chat turn. `mode` picks the prompt: "talk" (a listener, no cycle data) or "health"
    (answers grounded in the user's data)."""

    # Safety checks on the user's own words, before the daily limit and before any model call.
    crisis = ai_safety.detect_crisis(payload.question)
    urgent = ai_safety.detect_urgent(payload.question) is not None
    safety_hit = crisis or urgent
    # Fixed texts follow the app language, or Hindi when the person wrote in Devanagari.
    fixed_language = "hi" if payload.language == "en" and DEVANAGARI.search(payload.question) else payload.language

    # The daily limit is unchanged for ordinary messages. A message that trips a safety check is
    # never answered with "limit reached": it gets the fixed reply below, without a model call. A
    # follow-up in a session that had a crisis message today is not refused either (the person is
    # still talking); it is answered by the model but carries no support flag of its own.
    daily_limit = chat_daily_limit_for(current_user)
    sent_today = messages_sent_today(db, current_user.id)
    over_limit = sent_today >= daily_limit
    # The session scan only runs between the limit and the hard ceiling, so it stays bounded.
    follow_up = (over_limit and not safety_hit and bool(payload.session_id)
                 and sent_today < CRISIS_FOLLOWUP_CEILING_FACTOR * daily_limit
                 and session_had_crisis_today(db, current_user.id, payload.session_id))
    if over_limit and not safety_hit and not follow_up:
        raise HTTPException(
            status_code=429,
            detail="You've reached today's chat limit. It resets at midnight IST.",
        )

    session_id = payload.session_id or str(uuid.uuid4())
    context = ""
    answer = None

    if not over_limit or follow_up:
        building = True
        try:
            # Earlier turns of this conversation. A session id the user does not own matches no rows.
            history = []
            if payload.session_id and settings.CHAT_HISTORY_TURNS > 0:
                rows = recent_session_rows(db, current_user.id, payload.session_id, settings.CHAT_HISTORY_TURNS)
                history = trim_history(rows, settings.CHAT_HISTORY_TURNS, settings.CHAT_HISTORY_MAX_CHARS)

            if payload.mode == "health":
                if payload.include_context:
                    context = build_health_context(db, current_user)
                user_content = health_user_message(payload.question, context)
            else:
                # Just talk: the model is not given the user's cycle data at all.
                user_content = payload.question

            system_prompt = system_prompt_for(payload.mode, payload.language)
            if crisis:
                system_prompt = system_prompt + "\n\n" + ai_safety.crisis_instruction()
            messages = [{"role": "system", "content": system_prompt}, *history, {"role": "user", "content": user_content}]

            if crisis or follow_up:
                fallback = ai_safety.crisis_fallback(fixed_language)
            elif urgent:
                fallback = None  # the urgent-care text below stands alone
            else:
                fallback = ai_safety.output_fallback(fixed_language)
            building = False
            # Devanagari needs more tokens; English keeps the default cap (no extra argument).
            extra = {"max_tokens": HINDI_MAX_TOKENS} if payload.language == "hi" else {}
            answer = await checked_completion(messages, payload.question, fallback, **extra)
        except Exception as exc:
            # Log the failure type only: the message may contain provider keys or user text.
            logger.error("Chat LLM call failed: %s", type(exc).__name__)
            if not (safety_hit or follow_up):
                if building:
                    raise  # a bug in building the prompt is not a provider outage
                raise HTTPException(
                    status_code=502,
                    detail="Luna is unavailable right now. Please try again in a moment.",
                )
            answer = None
            if isinstance(exc, SQLAlchemyError):
                db.rollback()  # a failed query must not poison the session that stores the fixed reply

    # No model reply (provider down, or over the daily limit) on a safety hit: the fixed texts.
    support = None
    if answer is None and (crisis or follow_up):
        answer = ai_safety.crisis_fallback(fixed_language)
    if urgent:
        urgent_text = ai_safety.urgent_care_text(fixed_language)
        answer = urgent_text if answer is None else answer + "\n\n" + urgent_text
        support = dict(ai_safety.URGENT_SUPPORT)
    if crisis:
        support = ai_safety.crisis_support()  # the support card wins when both checks fired

    # Explicit times one microsecond apart, so a turn always reads back as user then assistant.
    now = datetime.utcnow()
    user_msg = ChatMessage(user_id=current_user.id, session_id=session_id, role="user",
                           content=payload.question, created_at=now)
    assistant_msg = ChatMessage(user_id=current_user.id, session_id=session_id, role="assistant",
                                content=answer, created_at=now + timedelta(microseconds=1))
    db.add_all([user_msg, assistant_msg])
    db.commit()
    db.refresh(assistant_msg)

    return ChatResponse(
        answer=answer,
        context_used=bool(context),
        message_id=str(assistant_msg.id),
        session_id=session_id,
        support=support,
    )
