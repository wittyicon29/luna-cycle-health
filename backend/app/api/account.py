from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.database import get_db
from ..models.models import (AIReport, Analysis, ChatMessage, ConsentRecord, DailyLog, Medication,
                             Period, Questionnaire, Subscription, User)
from ..schemas.schemas import PeriodResponse
from ..services.billing import ACTIVE_STATES
from .auth import get_current_user
from .daily_logs import entry_dict

router = APIRouter(prefix="/account", tags=["Account"])


class DeleteAccountRequest(BaseModel):
    confirm: str


@router.post("/delete")
def delete_account(
    payload: DeleteAccountRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Permanently delete the account and everything linked to it."""
    if payload.confirm != "DELETE":
        raise HTTPException(status_code=400, detail="Type DELETE to confirm account deletion")

    db.delete(current_user)  # cascades to periods, questionnaires, chats, analyses, tokens, consents, AI reports
    db.commit()
    return {"message": "Your account and all associated data have been permanently deleted."}


@router.get("/export")
def export_account_data(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Download everything stored about the current user as JSON."""
    uid = current_user.id
    periods = db.query(Period).filter(Period.user_id == uid).order_by(Period.start_date).all()
    questionnaires = db.query(Questionnaire).filter(Questionnaire.user_id == uid).order_by(Questionnaire.created_at).all()
    analyses = db.query(Analysis).filter(Analysis.user_id == uid).order_by(Analysis.created_at).all()
    messages = db.query(ChatMessage).filter(ChatMessage.user_id == uid).order_by(ChatMessage.created_at).all()
    consents = db.query(ConsentRecord).filter(ConsentRecord.user_id == uid).order_by(ConsentRecord.created_at).all()
    reports = db.query(AIReport).filter(AIReport.user_id == uid).order_by(AIReport.created_at).all()

    meds = db.query(Medication).filter(Medication.user_id == uid).order_by(Medication.created_at).all()

    logs = db.query(DailyLog).filter(DailyLog.user_id == uid).order_by(DailyLog.log_date).all()

    sub = db.query(Subscription).filter(Subscription.user_id == uid).first()
    plan = None
    if sub is not None:  # plan status only; the purchase token is never exported
        plan = {
            "active": sub.state in ACTIVE_STATES and sub.expiry_time > datetime.utcnow(),
            "state": sub.state,
            "expires_at": sub.expiry_time.isoformat(),
            "product_id": sub.product_id,
        }

    data = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "account": {"email": current_user.email, "created_at": current_user.created_at.isoformat()},
        "periods": [PeriodResponse.model_validate(p).model_dump(mode="json") for p in periods],
        "medications": [
            {"id": str(m.id), "name": m.name, "archived": m.archived, "created_at": m.created_at.isoformat()}
            for m in meds
        ],
        "daily_logs": [entry_dict(r) for r in logs],
        "plan": plan,
        "questionnaires": [
            {"id": str(q.id), "created_at": q.created_at.isoformat(), "responses": q.responses}
            for q in questionnaires
        ],
        "analyses": [
            {
                "id": str(a.id),
                "analysis_type": a.analysis_type,
                "created_at": a.created_at.isoformat(),
                "predictions": a.predictions,
                "health_insights": a.health_insights,
                "risk_flags": a.risk_flags,
                "recommendations": a.recommendations,
                "cycle_health_score": a.cycle_health_score,
                "llm_response": a.llm_response,
            }
            for a in analyses
        ],
        "chat_messages": [
            {"id": str(m.id), "session_id": m.session_id, "role": m.role,
             "content": m.content, "created_at": m.created_at.isoformat()}
            for m in messages
        ],
        "consents": [
            {"purpose": c.purpose, "granted": c.granted,
             "policy_version": c.policy_version, "created_at": c.created_at.isoformat()}
            for c in consents
        ],
        "ai_reports": [
            {"id": str(r.id), "target_type": r.target_type, "target_id": str(r.target_id), "reason": r.reason,
             "comment": r.comment, "content_snapshot": r.content_snapshot, "created_at": r.created_at.isoformat()}
            for r in reports
        ],
    }
    return JSONResponse(
        content=data,
        headers={
            "Content-Disposition": 'attachment; filename="luna-health-export.json"',
            "Cache-Control": "no-store",
        },
    )
