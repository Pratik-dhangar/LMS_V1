"""
Write-behind database persistence operations for Live Session Studio v2.
Database sessions are strictly short-lived (never held open across websocket receives).
"""
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, select, update

from app.db.session import AsyncSessionLocal
from app.v2.models import LSSBoardObject, LSSBoardStroke, LSSRoom

DEFAULT_VIEW: dict[str, float] = {"cx": 0.0, "cy": 0.0, "w": 1920.0, "h": 1080.0}
DEFAULT_TOOL_ACCESS: dict[str, bool] = {"select": True, "drag": True, "draw": True, "view": True}


@dataclass
class PendingChanges:
    """Buffered mutations for a room to be flushed in a single DB transaction."""
    dirty_room_meta: bool = False
    room_rev: int = 0
    view_rect: dict[str, float] = field(default_factory=lambda: dict(DEFAULT_VIEW))
    tool_access: dict[str, bool] = field(default_factory=lambda: dict(DEFAULT_TOOL_ACCESS))
    status: str = "active"
    admission_state: str = "waiting"
    learner_id: str | None = None
    learner_display_name: str | None = None
    upserted_objects: dict[str, dict[str, Any]] = field(default_factory=dict)
    deleted_object_ids: set[str] = field(default_factory=set)
    restored_object_ids: set[str] = field(default_factory=set)
    added_strokes: dict[str, dict[str, Any]] = field(default_factory=dict)
    soft_deleted_stroke_ids: set[str] = field(default_factory=set)
    restored_stroke_ids: set[str] = field(default_factory=set)


@dataclass
class LoadedRoomData:
    room_id: str
    join_code: str
    status: str
    admission_state: str
    learner_id: str | None
    learner_display_name: str | None
    created_at_ts: float
    rev: int
    view_rect: dict[str, float]
    tool_access: dict[str, bool]
    objects: dict[str, dict[str, Any]]
    strokes: dict[str, dict[str, Any]]
    deleted_objects: dict[str, dict[str, Any]] = field(default_factory=dict)
    deleted_strokes: dict[str, dict[str, Any]] = field(default_factory=dict)


async def create_room_in_db(
    room_id: str,
    join_code: str,
    trainer_id: str = "1",
) -> LSSRoom:
    """Create a new room in the database in a short-lived transaction."""
    async with AsyncSessionLocal() as db:
        room = LSSRoom(
            session_id=room_id,
            trainer_id=trainer_id,
            learner_id=None,
            join_code=join_code,
            admission_state="waiting",
            status="active",
            peer_state="waiting",
            tool_access=dict(DEFAULT_TOOL_ACCESS),
            view_rect=dict(DEFAULT_VIEW),
            rev=0,
        )
        db.add(room)
        await db.commit()
        await db.refresh(room)
        return room


async def load_room_from_db(room_id: str) -> LoadedRoomData | None:
    """Lazily load room metadata, board objects, and non-deleted strokes from DB."""
    async with AsyncSessionLocal() as db:
        stmt = select(LSSRoom).where(LSSRoom.session_id == room_id)
        res = await db.execute(stmt)
        room = res.scalar_one_or_none()
        if not room:
            return None

        obj_stmt = (
            select(LSSBoardObject)
            .where(LSSBoardObject.room_id == room_id)
            .order_by(LSSBoardObject.z.asc())
        )
        obj_res = await db.execute(obj_stmt)
        objects: dict[str, dict[str, Any]] = {}
        deleted_objects: dict[str, dict[str, Any]] = {}
        for o in obj_res.scalars().all():
            if o.deleted:
                deleted_objects[o.id] = o.to_dict()
            else:
                objects[o.id] = o.to_dict()

        stroke_stmt = (
            select(LSSBoardStroke)
            .where(LSSBoardStroke.room_id == room_id)
            .order_by(LSSBoardStroke.created_at.asc())
        )
        stroke_res = await db.execute(stroke_stmt)
        strokes: dict[str, dict[str, Any]] = {}
        deleted_strokes: dict[str, dict[str, Any]] = {}
        for s in stroke_res.scalars().all():
            if s.deleted:
                deleted_strokes[s.id] = s.to_dict()
            else:
                strokes[s.id] = s.to_dict()

        created_at_ts = (
            room.created_at.replace(tzinfo=UTC).timestamp()
            if room.created_at and room.created_at.tzinfo is None
            else (room.created_at.timestamp() if room.created_at else datetime.now(UTC).timestamp())
        )

        return LoadedRoomData(
            room_id=room.session_id,
            join_code=room.join_code,
            status=room.status,
            admission_state=room.admission_state,
            learner_id=room.learner_id,
            learner_display_name=room.learner_display_name,
            created_at_ts=created_at_ts,
            rev=int(room.rev or 0),
            view_rect=dict(room.view_rect or DEFAULT_VIEW),
            tool_access=dict(room.tool_access or DEFAULT_TOOL_ACCESS),
            objects=objects,
            strokes=strokes,
            deleted_objects=deleted_objects,
            deleted_strokes=deleted_strokes,
        )


async def resolve_join_code(code: str, ttl_seconds: float) -> str | None:
    """Resolve an active code only when it identifies a single room."""
    cutoff = datetime.now(UTC) - timedelta(seconds=ttl_seconds)
    async with AsyncSessionLocal() as db:
        matches = await db.scalars(
            select(LSSRoom.session_id).where(
                LSSRoom.join_code == code, LSSRoom.status == "active", LSSRoom.created_at > cutoff,
            ).limit(2)
        )
        room_ids = matches.all()
        return room_ids[0] if len(room_ids) == 1 else None


async def flush_room_changes(room_id: str, changes: PendingChanges) -> None:
    """
    Persist all buffered changes for a room in ONE short-lived database transaction.
    """
    async with AsyncSessionLocal() as db:
        if changes.dirty_room_meta:
            await db.execute(
                update(LSSRoom)
                .where(LSSRoom.session_id == room_id)
                .values(
                    rev=changes.room_rev,
                    view_rect=changes.view_rect,
                    tool_access=changes.tool_access,
                    status=changes.status,
                    admission_state=changes.admission_state,
                    learner_id=changes.learner_id,
                    learner_display_name=changes.learner_display_name,
                )
            )

        if changes.deleted_object_ids:
            await db.execute(
                update(LSSBoardObject)
                .where(
                    LSSBoardObject.room_id == room_id,
                    LSSBoardObject.id.in_(list(changes.deleted_object_ids)),
                )
                .values(deleted=True)
            )

        if changes.restored_object_ids:
            await db.execute(
                update(LSSBoardObject)
                .where(
                    LSSBoardObject.room_id == room_id,
                    LSSBoardObject.id.in_(list(changes.restored_object_ids)),
                )
                .values(deleted=False)
            )

        if changes.upserted_objects:
            obj_ids = list(changes.upserted_objects.keys())
            existing_stmt = select(LSSBoardObject).where(
                LSSBoardObject.room_id == room_id,
                LSSBoardObject.id.in_(obj_ids),
            )
            existing_res = await db.execute(existing_stmt)
            existing_map = {o.id: o for o in existing_res.scalars().all()}

            core_keys = {"id", "kind", "x", "y", "w", "h", "z", "rev", "bucketId"}
            for obj_id, obj_data in changes.upserted_objects.items():
                extra_props = {k: v for k, v in obj_data.items() if k not in core_keys}
                if obj_id in existing_map:
                    existing = existing_map[obj_id]
                    existing.kind = str(obj_data["kind"])
                    existing.x = float(obj_data["x"])
                    existing.y = float(obj_data["y"])
                    existing.w = float(obj_data["w"])
                    existing.h = float(obj_data["h"])
                    existing.z = int(obj_data["z"])
                    existing.rev = int(obj_data["rev"])
                    existing.bucket_id = obj_data.get("bucketId")
                    existing.props = extra_props
                    existing.deleted = obj_id in changes.deleted_object_ids
                else:
                    db.add(
                        LSSBoardObject(
                            id=obj_id,
                            room_id=room_id,
                            kind=str(obj_data["kind"]),
                            x=float(obj_data["x"]),
                            y=float(obj_data["y"]),
                            w=float(obj_data["w"]),
                            h=float(obj_data["h"]),
                            z=int(obj_data["z"]),
                            rev=int(obj_data["rev"]),
                            bucket_id=obj_data.get("bucketId"),
                            props=extra_props,
                            deleted=obj_id in changes.deleted_object_ids,
                        )
                    )

        if changes.added_strokes:
            stroke_ids = list(changes.added_strokes.keys())
            await db.execute(
                delete(LSSBoardStroke).where(
                    LSSBoardStroke.room_id == room_id,
                    LSSBoardStroke.id.in_(stroke_ids),
                )
            )
            for stroke_id, s_data in changes.added_strokes.items():
                db.add(
                    LSSBoardStroke(
                        id=stroke_id,
                        room_id=room_id,
                        pts=[float(p) for p in s_data["pts"]],
                        color=str(s_data["color"]),
                        width=float(s_data["width"]),
                        author=str(s_data["author"]),
                        tool=str(s_data.get("tool", "pen")),
                        deleted=stroke_id in changes.soft_deleted_stroke_ids,
                    )
                )

        if changes.soft_deleted_stroke_ids:
            await db.execute(
                update(LSSBoardStroke)
                .where(
                    LSSBoardStroke.room_id == room_id,
                    LSSBoardStroke.id.in_(list(changes.soft_deleted_stroke_ids)),
                )
                .values(deleted=True)
            )

        if changes.restored_stroke_ids:
            await db.execute(
                update(LSSBoardStroke)
                .where(
                    LSSBoardStroke.room_id == room_id,
                    LSSBoardStroke.id.in_(list(changes.restored_stroke_ids)),
                )
                .values(deleted=False)
            )

        await db.commit()
