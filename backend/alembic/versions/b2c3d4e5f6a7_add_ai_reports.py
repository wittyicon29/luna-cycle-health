"""add ai_reports

Revision ID: b2c3d4e5f6a7
Revises: a1b2c3d4e5f6
Create Date: 2026-12-04 10:00:00.000000

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = 'b2c3d4e5f6a7'
down_revision = 'a1b2c3d4e5f6'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'ai_reports',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column('user_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('target_type', sa.String(), nullable=False),
        sa.Column('target_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('reason', sa.String(), nullable=False),
        sa.Column('comment', sa.Text(), nullable=True),  # encrypted by the app (EncryptedText)
        sa.Column('content_snapshot', sa.Text(), nullable=False),  # encrypted by the app (EncryptedText)
        sa.Column('created_at', sa.DateTime(), nullable=True),
        sa.UniqueConstraint('user_id', 'target_type', 'target_id', name='uq_ai_reports_user_target'),
    )
    op.create_index('ix_ai_reports_user_id', 'ai_reports', ['user_id'])


def downgrade() -> None:
    op.drop_index('ix_ai_reports_user_id', table_name='ai_reports')
    op.drop_table('ai_reports')
