"""Store Studio room asset metadata."""

import sqlalchemy as sa

from alembic import op

revision = "0007_v2_assets"
down_revision = "0006_v2_join_code_index"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "lss_assets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("room_id", sa.String(100), sa.ForeignKey("lss_rooms.session_id"), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("mime", sa.String(64), nullable=False),
        sa.Column("size", sa.BigInteger(), nullable=False),
        sa.Column("thumbnail_size", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_lss_assets_room_id", "lss_assets", ["room_id"])


def downgrade() -> None:
    op.drop_table("lss_assets")
