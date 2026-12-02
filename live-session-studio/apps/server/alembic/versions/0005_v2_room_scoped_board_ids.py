"""Scope stored object and stroke identifiers to their room."""

from alembic import op

revision = "0005_v2_room_scoped_board_ids"
down_revision = "0004_v2_object_soft_delete"
branch_labels = None
depends_on = None

BOARD_TABLES = ("lss_board_objects", "lss_board_strokes")


def upgrade() -> None:
    for table in BOARD_TABLES:
        op.alter_column(table, "session_id", new_column_name="room_id")
        op.execute(f"ALTER INDEX ix_{table}_session_id RENAME TO ix_{table}_room_id")
        op.drop_constraint(f"{table}_pkey", table, type_="primary")
        op.create_primary_key(f"{table}_pkey", table, ["room_id", "id"])


def downgrade() -> None:
    # If rooms now share an ID, Postgres rejects the old key and rolls back
    # the migration transaction. Keep every row and leave the new schema in place.
    for table in reversed(BOARD_TABLES):
        op.drop_constraint(f"{table}_pkey", table, type_="primary")
        op.create_primary_key(f"{table}_pkey", table, ["id"])
        op.alter_column(table, "room_id", new_column_name="session_id")
        op.execute(f"ALTER INDEX ix_{table}_room_id RENAME TO ix_{table}_session_id")
