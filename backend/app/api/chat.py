import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from ..core.config import settings
from ..core.database import get_db
from ..core.limiter import limiter
from ..models.models import User, Period, Questionnaire, Analysis, ChatMessage
from ..schemas.schemas import ChatMessageResponse, ChatRequest, ChatResponse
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


def recent_session_rows(db: Session, user_id: UUID, session_id: str, max_turns: int) -> List[Tuple[str, str]]:
    """(role, content) of the newest messages of this user's session, oldest first."""
    rows = db.query(ChatMessage).filter(
        ChatMessage.user_id == user_id,
        ChatMessage.session_id == session_id,
    ).order_by(ChatMessage.created_at.desc()).limit(max_turns * 2).all()
    return [(m.role, m.content) for m in reversed(rows)]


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

    if messages_sent_today(db, current_user.id) >= chat_daily_limit_for(current_user):
        raise HTTPException(
            status_code=429,
            detail="You've reached today's chat limit. It resets at midnight IST.",
        )

    # Earlier turns of this conversation. A session id the user does not own matches no rows.
    history = []
    if payload.session_id and settings.CHAT_HISTORY_TURNS > 0:
        rows = recent_session_rows(db, current_user.id, payload.session_id, settings.CHAT_HISTORY_TURNS)
        history = trim_history(rows, settings.CHAT_HISTORY_TURNS, settings.CHAT_HISTORY_MAX_CHARS)
    session_id = payload.session_id or str(uuid.uuid4())

    context = ""
    if payload.mode == "health":
        if payload.include_context:
            context = build_health_context(db, current_user)
        user_content = health_user_message(payload.question, context)
    else:
        # Just talk: the model is not given the user's cycle data at all.
        user_content = payload.question

    system_prompt = system_prompt_for(payload.mode, payload.language)
    messages = [{"role": "system", "content": system_prompt}, *history, {"role": "user", "content": user_content}]

    try:
        # Devanagari needs more tokens; English keeps the default cap (no extra argument).
        extra = {"max_tokens": HINDI_MAX_TOKENS} if payload.language == "hi" else {}
        answer = await llm_service.chat_completion(messages, **extra)
    except Exception as exc:
        # Log the failure type only: the message may contain provider keys or user text.
        logger.error("Chat LLM call failed: %s", type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail="Luna is unavailable right now. Please try again in a moment.",
        )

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
        session_id=session_id
    )
