"""Alembic revision 0004: Add soft-delete column to lss_board_objects

Revision ID: 0004_v2_object_soft_delete
Revises: 0003_v2_auth_and_soft_delete
Create Date: 2026-12-01
"""
from alembic import op
import sqlalchemy as sa

revision = "0004_v2_object_soft_delete"
down_revision = "0003_v2_auth_and_soft_delete"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "lss_board_objects",
        sa.Column("deleted", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )


def downgrade() -> None:
    op.drop_column("lss_board_objects", "deleted")
