"""Index join codes for admission by code alone."""

from alembic import op

revision = "0006_v2_join_code_index"
down_revision = "0005_v2_room_scoped_board_ids"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("ix_lss_rooms_join_code", "lss_rooms", ["join_code"])


def downgrade() -> None:
    op.drop_index("ix_lss_rooms_join_code", table_name="lss_rooms")
