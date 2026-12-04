"""Persist pen and highlighter semantics for board strokes."""
import sqlalchemy as sa
from alembic import op

revision = "0008_v2_stroke_tool"
down_revision = "0007_v2_assets"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("lss_board_strokes", sa.Column("tool", sa.String(20), nullable=False, server_default="pen"))
    op.create_check_constraint("ck_lss_board_strokes_tool", "lss_board_strokes", "tool IN ('pen', 'highlighter')")


def downgrade() -> None:
    op.drop_constraint("ck_lss_board_strokes_tool", "lss_board_strokes", type_="check")
    op.drop_column("lss_board_strokes", "tool")
