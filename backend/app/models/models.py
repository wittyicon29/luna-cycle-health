from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Text, Date, Boolean, JSON, UniqueConstraint, Enum as SQLEnum
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from datetime import datetime
import uuid
import enum
from ..core.database import Base
from ..core.crypto_types import EncryptedJSON, EncryptedText

class FlowIntensity(str, enum.Enum):
    light = "light"
    medium = "medium"
    heavy = "heavy"

class User(Base):
    __tablename__ = "users"
    
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email = Column(String, unique=True, index=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    is_email_verified = Column(Boolean, default=False)
    email_verification_token = Column(String, nullable=True)
    email_verification_expires = Column(DateTime, nullable=True)
    password_reset_token = Column(String, nullable=True)
    password_reset_expires = Column(DateTime, nullable=True)
    default_cycle_length = Column(Integer, default=28)
    has_completed_questionnaire = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    
    periods = relationship("Period", back_populates="user", cascade="all, delete-orphan")
    questionnaires = relationship("Questionnaire", back_populates="user", cascade="all, delete-orphan")
    analyses = relationship("Analysis", back_populates="user", cascade="all, delete-orphan")
    refresh_tokens = relationship("RefreshToken", back_populates="user", cascade="all, delete-orphan")
    chat_messages = relationship("ChatMessage", back_populates="user", cascade="all, delete-orphan")
    consents = relationship("ConsentRecord", back_populates="user", cascade="all, delete-orphan")
    medications = relationship("Medication", back_populates="user", cascade="all, delete-orphan")
    daily_logs = relationship("DailyLog", back_populates="user", cascade="all, delete-orphan")
    subscription = relationship("Subscription", back_populates="user", cascade="all, delete-orphan", uselist=False)
    ai_reports = relationship("AIReport", back_populates="user", cascade="all, delete-orphan")

class Period(Base):
    __tablename__ = "periods"
    
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    start_date = Column(Date, nullable=False, index=True)
    end_date = Column(Date)
    cycle_length = Column(Integer)
    flow_intensity = Column(SQLEnum(FlowIntensity))
    pain_level = Column(Integer)
    symptoms = Column(JSON, default=list)
    notes = Column(EncryptedText)
    created_at = Column(DateTime, default=datetime.utcnow)
    
    user = relationship("User", back_populates="periods")

class Medication(Base):
    __tablename__ = "medications"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(EncryptedText, nullable=False)
    archived = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="medications")


class Subscription(Base):
    __tablename__ = "subscriptions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    product_id = Column(String, nullable=False)
    purchase_token = Column(EncryptedText, nullable=False)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    state = Column(String, nullable=False)
    expiry_time = Column(DateTime, nullable=False)  # naive UTC
    auto_renewing = Column(Boolean, default=False, nullable=False)
    acknowledged = Column(Boolean, default=False, nullable=False)
    last_verified_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    user = relationship("User", back_populates="subscription")


class DailyLog(Base):
    __tablename__ = "daily_logs"
    __table_args__ = (UniqueConstraint("user_id", "log_date", name="uq_daily_logs_user_date"),)

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    log_date = Column(Date, nullable=False, index=True)
    data = Column(EncryptedJSON, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    user = relationship("User", back_populates="daily_logs")


class Questionnaire(Base):
    __tablename__ = "questionnaires"
    
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    responses = Column(EncryptedJSON, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    
    user = relationship("User", back_populates="questionnaires")

class Analysis(Base):
    __tablename__ = "analyses"
    
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    analysis_type = Column(String)
    input_data = Column(EncryptedJSON)
    llm_response = Column(EncryptedText)
    predictions = Column(JSON)
    health_insights = Column(JSON)
    risk_flags = Column(JSON)
    recommendations = Column(JSON)
    cycle_health_score = Column(Integer)
    avg_cycle_length = Column(Integer)
    cycle_std_deviation = Column(Integer)
    model_used = Column(String)  # the chat model id that wrote the report, or "statistics-only"
    created_at = Column(DateTime, default=datetime.utcnow)
    
    user = relationship("User", back_populates="analyses")

class RefreshToken(Base):
    __tablename__ = "refresh_tokens"
    
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    token_hash = Column(String, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    is_revoked = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    
    user = relationship("User", back_populates="refresh_tokens")

class ChatMessage(Base):
    __tablename__ = "chat_messages"
    
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    session_id = Column(String, index=True)
    role = Column(String, nullable=False)
    content = Column(EncryptedText, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    
    user = relationship("User", back_populates="chat_messages")


class ConsentRecord(Base):
    __tablename__ = "consent_records"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    purpose = Column(String, nullable=False)
    policy_version = Column(String, nullable=False)
    granted = Column(Boolean, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="consents")


class AIReport(Base):
    """A user's report of one AI output: a Luna chat reply or an insights analysis.

    content_snapshot is a copy of the reported text taken when the report is made, so the report
    stays readable after the original is changed or removed. target_id has no foreign key for the
    same reason. One report per user and target (the unique constraint makes the API idempotent).
    """
    __tablename__ = "ai_reports"
    __table_args__ = (UniqueConstraint("user_id", "target_type", "target_id", name="uq_ai_reports_user_target"),)

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    target_type = Column(String, nullable=False)  # "chat_message" or "analysis"
    target_id = Column(UUID(as_uuid=True), nullable=False)
    reason = Column(String, nullable=False)
    comment = Column(EncryptedText)
    content_snapshot = Column(EncryptedText, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="ai_reports")
