"""Alembic revision 0003: Add v2 auth/admission columns and stroke soft-delete

Revision ID: 0003_v2_auth_and_soft_delete
Revises: 0002_v2_lss_tables
Create Date: 2026-11-30
"""
from alembic import op
import sqlalchemy as sa

revision = "0003_v2_auth_and_soft_delete"
down_revision = "0002_v2_lss_tables"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("lss_rooms", sa.Column("join_code", sa.String(20), nullable=False, server_default="000000"))
    op.add_column("lss_rooms", sa.Column("learner_display_name", sa.String(100), nullable=True))
    op.add_column("lss_rooms", sa.Column("admission_state", sa.String(20), nullable=False, server_default="waiting"))
    op.add_column("lss_board_strokes", sa.Column("deleted", sa.Boolean(), nullable=False, server_default=sa.text("false")))


def downgrade() -> None:
    op.drop_column("lss_board_strokes", "deleted")
    op.drop_column("lss_rooms", "admission_state")
    op.drop_column("lss_rooms", "learner_display_name")
    op.drop_column("lss_rooms", "join_code")
