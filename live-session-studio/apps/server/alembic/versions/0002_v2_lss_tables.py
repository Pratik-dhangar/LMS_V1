"""Alembic revision 0002: Add v2 lss_ tables

Revision ID: 0002_v2_lss_tables
Revises: 0001_initial
Create Date: 2026-11-30
"""
from alembic import op
import sqlalchemy as sa

revision = "0002_v2_lss_tables"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. lss_rooms
    op.create_table(
        "lss_rooms",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("session_id", sa.String(100), nullable=False, unique=True, index=True),
        sa.Column("trainer_id", sa.String(100), nullable=False, default="1", index=True),
        sa.Column("learner_id", sa.String(100), nullable=True, default="2", index=True),
        sa.Column("status", sa.String(20), nullable=False, default="active", index=True),
        sa.Column("peer_state", sa.String(30), nullable=False, default="waiting"),
        sa.Column("tool_access", sa.JSON(), nullable=False),
        sa.Column("view_rect", sa.JSON(), nullable=False),
        sa.Column("rev", sa.Integer(), nullable=False, default=0),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )

    # 2. lss_board_objects
    op.create_table(
        "lss_board_objects",
        sa.Column("id", sa.String(100), primary_key=True, index=True),
        sa.Column("session_id", sa.String(100), nullable=False, index=True),
        sa.Column("kind", sa.String(30), nullable=False, index=True),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("w", sa.Float(), nullable=False),
        sa.Column("h", sa.Float(), nullable=False),
        sa.Column("z", sa.Integer(), nullable=False, default=0),
        sa.Column("rev", sa.Integer(), nullable=False, default=1),
        sa.Column("bucket_id", sa.String(100), nullable=True, index=True),
        sa.Column("props", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )

    # 3. lss_board_strokes
    op.create_table(
        "lss_board_strokes",
        sa.Column("id", sa.String(100), primary_key=True, index=True),
        sa.Column("session_id", sa.String(100), nullable=False, index=True),
        sa.Column("pts", sa.JSON(), nullable=False),
        sa.Column("color", sa.String(50), nullable=False),
        sa.Column("width", sa.Float(), nullable=False),
        sa.Column("author", sa.String(20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )


def downgrade() -> None:
    op.drop_table("lss_board_strokes")
    op.drop_table("lss_board_objects")
    op.drop_table("lss_rooms")
