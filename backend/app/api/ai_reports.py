"""Reports of AI output: "Report this answer" in chat and "Report a problem" in insights."""
import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.config import settings
from ..core.database import get_db
from ..core.limiter import limiter
from ..models.models import AIReport, Analysis, ChatMessage, User
from ..schemas.schemas import AIReportCreate, AIReportResponse
from .auth import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ai-reports", tags=["AI reports"])

# One answer for "no such id", "someone else's" and "not an AI output", so ids cannot be probed.
TARGET_NOT_FOUND = "We couldn't find that answer. Please try again."


def reported_text(db: Session, user: User, target_type: str, target_id) -> str:
    """The text of the user's own AI output being reported; 404 when it is not theirs or not AI output."""
    if target_type == "chat_message":
        row = db.query(ChatMessage).filter(
            ChatMessage.id == target_id,
            ChatMessage.user_id == user.id,
            ChatMessage.role == "assistant",
        ).first()
        text = row.content if row else None
    else:
        row = db.query(Analysis).filter(Analysis.id == target_id, Analysis.user_id == user.id).first()
        text = (row.llm_response or "") if row else None
    if text is None:
        raise HTTPException(status_code=404, detail=TARGET_NOT_FOUND)
    return text


def existing_report(db: Session, user: User, payload: AIReportCreate):
    return db.query(AIReport).filter(
        AIReport.user_id == user.id,
        AIReport.target_type == payload.target_type,
        AIReport.target_id == payload.target_id,
    ).first()


@router.post("", response_model=AIReportResponse, status_code=201)
@limiter.limit(settings.AI_REPORT_RATE_LIMIT)
def create_ai_report(
    request: Request,
    response: Response,
    payload: AIReportCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Report one AI output. Sending the same target again returns the first report (200) unchanged."""
    snapshot = reported_text(db, current_user, payload.target_type, payload.target_id)

    report = existing_report(db, current_user, payload)
    if report is None:
        report = AIReport(
            user_id=current_user.id,
            target_type=payload.target_type,
            target_id=payload.target_id,
            reason=payload.reason,
            comment=payload.comment,
            content_snapshot=snapshot,
        )
        db.add(report)
        try:
            db.commit()
        except IntegrityError:  # the same report arrived twice at once; the other request won
            db.rollback()
            report = existing_report(db, current_user, payload)
            response.status_code = 200
        else:
            db.refresh(report)
            # No message text and no comment in the log line: only what a reviewer needs to find the row.
            logger.warning("AI output reported: report_id=%s target_type=%s reason=%s",
                           report.id, report.target_type, report.reason)
    else:
        response.status_code = 200
    return AIReportResponse(id=report.id)
