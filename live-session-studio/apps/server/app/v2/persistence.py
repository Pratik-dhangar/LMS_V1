"""
Database persistence operations for Live Session Studio v2.
"""
from typing import Dict, List, Optional, Tuple
from sqlalchemy import select, and_, delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.v2.models import LSSRoom, LSSBoardObject, LSSBoardStroke
from app.protocol.generated import ErrorCode


DEFAULT_VIEW = {"cx": 0.0, "cy": 0.0, "w": 1920.0, "h": 1080.0}
DEFAULT_TOOL_ACCESS = {"select": True, "drag": True, "draw": True, "view": True}


async def get_or_create_room(session_id: str, db: AsyncSession) -> LSSRoom:
    """Retrieve existing room or create a new active 1-to-1 live session room."""
    stmt = select(LSSRoom).where(LSSRoom.session_id == session_id)
    res = await db.execute(stmt)
    room = res.scalar_one_or_none()

    if not room:
        room = LSSRoom(
            session_id=session_id,
            trainer_id="1",
            learner_id="2",
            status="active",
            peer_state="waiting",
            tool_access=DEFAULT_TOOL_ACCESS,
            view_rect=DEFAULT_VIEW,
            rev=0,
        )
        db.add(room)
        await db.commit()
        await db.refresh(room)

    return room


async def get_room_snapshot(session_id: str, db: AsyncSession) -> dict:
    """Build a complete Protocol v1 SnapshotPayload dictionary for late joiners / reconnections."""
    room = await get_or_create_room(session_id, db)

    # 1. Fetch board objects
    obj_stmt = select(LSSBoardObject).where(LSSBoardObject.session_id == session_id).order_by(LSSBoardObject.z.asc())
    obj_res = await db.execute(obj_stmt)
    objects = [o.to_dict() for o in obj_res.scalars().all()]

    # 2. Fetch strokes
    stroke_stmt = select(LSSBoardStroke).where(LSSBoardStroke.session_id == session_id).order_by(LSSBoardStroke.created_at.asc())
    stroke_res = await db.execute(stroke_stmt)
    strokes = [s.to_dict() for s in stroke_res.scalars().all()]

    return {
        "objects": objects,
        "strokes": strokes,
        "view": room.view_rect or DEFAULT_VIEW,
        "toolAccess": room.tool_access or DEFAULT_TOOL_ACCESS,
        "rev": room.rev or 0,
    }


async def add_board_object(session_id: str, obj_data: dict, db: AsyncSession) -> Tuple[dict, int]:
    """Persist a new board object and increment room rev."""
    room = await get_or_create_room(session_id, db)
    room.rev = (room.rev or 0) + 1

    obj_id = obj_data["id"]
    kind = obj_data["kind"]
    x = float(obj_data.get("x", 0.0))
    y = float(obj_data.get("y", 0.0))
    w = float(obj_data.get("w", 100.0))
    h = float(obj_data.get("h", 100.0))
    z = int(obj_data.get("z", 0))
    rev = int(obj_data.get("rev", 1))
    bucket_id = obj_data.get("bucketId")

    # Extra properties specific to the kind
    extra_props = {
        k: v for k, v in obj_data.items()
        if k not in ("id", "kind", "x", "y", "w", "h", "z", "rev", "bucketId")
    }

    # Delete existing with same id if any (idempotent add)
    await db.execute(delete(LSSBoardObject).where(
        and_(LSSBoardObject.session_id == session_id, LSSBoardObject.id == obj_id)
    ))

    new_obj = LSSBoardObject(
        id=obj_id,
        session_id=session_id,
        kind=kind,
        x=x,
        y=y,
        w=w,
        h=h,
        z=z,
        rev=rev,
        bucket_id=bucket_id,
        props=extra_props,
    )
    db.add(new_obj)
    await db.commit()
    await db.refresh(new_obj)

    return new_obj.to_dict(), room.rev


async def update_board_object(
    session_id: str,
    obj_id: str,
    client_rev: int,
    patch: dict,
    db: AsyncSession,
) -> Tuple[Optional[dict], Optional[ErrorCode], int]:
    """
    Apply a partial update to an existing board object.
    Enforces optimistic concurrency checking against `rev`.
    """
    stmt = select(LSSBoardObject).where(
        and_(LSSBoardObject.session_id == session_id, LSSBoardObject.id == obj_id)
    )
    res = await db.execute(stmt)
    obj = res.scalar_one_or_none()

    if not obj:
        return None, ErrorCode.ERR_INVALID_MESSAGE, 0

    # Optimistic concurrency check: client rev must match current obj rev
    if obj.rev != client_rev:
        return None, ErrorCode.ERR_STALE_REVISION, obj.rev

    # Increment revisions
    room = await get_or_create_room(session_id, db)
    room.rev = (room.rev or 0) + 1
    new_obj_rev = obj.rev + 1
    obj.rev = new_obj_rev

    # Apply core fields if patched
    if "x" in patch:
        obj.x = float(patch["x"])
    if "y" in patch:
        obj.y = float(patch["y"])
    if "w" in patch:
        obj.w = float(patch["w"])
    if "h" in patch:
        obj.h = float(patch["h"])
    if "z" in patch:
        obj.z = int(patch["z"])
    if "bucketId" in patch:
        obj.bucket_id = patch["bucketId"]

    # Apply custom props
    existing_props = dict(obj.props or {})
    for k, v in patch.items():
        if k not in ("id", "kind", "x", "y", "w", "h", "z", "rev", "bucketId"):
            existing_props[k] = v
    obj.props = existing_props

    await db.commit()
    await db.refresh(obj)

    return obj.to_dict(), None, new_obj_rev


async def delete_board_object(session_id: str, obj_id: str, db: AsyncSession) -> Tuple[bool, int]:
    """Delete an object from the whiteboard."""
    room = await get_or_create_room(session_id, db)
    room.rev = (room.rev or 0) + 1

    del_stmt = delete(LSSBoardObject).where(
        and_(LSSBoardObject.session_id == session_id, LSSBoardObject.id == obj_id)
    )
    result = await db.execute(del_stmt)
    await db.commit()

    deleted = result.rowcount > 0
    return deleted, room.rev


async def commit_stroke(
    session_id: str,
    stroke_data: dict,
    author: str,
    db: AsyncSession,
) -> Tuple[dict, int]:
    """Store committed stroke after polyline points simplification."""
    room = await get_or_create_room(session_id, db)
    room.rev = (room.rev or 0) + 1

    stroke_id = stroke_data["id"]
    raw_pts = stroke_data.get("pts", [])
    
    # Delete existing with same id if any (idempotent commit)
    await db.execute(delete(LSSBoardStroke).where(LSSBoardStroke.id == stroke_id))

    # Simple decimation: ensure flat [x, y, x, y] floats
    pts = [round(float(p), 2) for p in raw_pts]
    color = str(stroke_data.get("color", "#000000"))
    width = float(stroke_data.get("width", 2.0))

    stroke = LSSBoardStroke(
        id=stroke_id,
        session_id=session_id,
        pts=pts,
        color=color,
        width=width,
        author=author,
    )
    db.add(stroke)
    await db.commit()
    await db.refresh(stroke)

    return stroke.to_dict(), room.rev


async def update_view_rect(session_id: str, view_data: dict, db: AsyncSession) -> dict:
    """Update last known visible world rectangle for snapshots."""
    room = await get_or_create_room(session_id, db)
    room.view_rect = {
        "cx": float(view_data["cx"]),
        "cy": float(view_data["cy"]),
        "w": float(view_data["w"]),
        "h": float(view_data["h"]),
    }
    await db.commit()
    return room.view_rect


async def update_tool_access(session_id: str, access_data: dict, db: AsyncSession) -> dict:
    """Update trainer-controlled tool access permissions for learner."""
    room = await get_or_create_room(session_id, db)
    room.tool_access = {
        "select": bool(access_data.get("select", True)),
        "drag": bool(access_data.get("drag", True)),
        "draw": bool(access_data.get("draw", True)),
        "view": bool(access_data.get("view", True)),
    }
    await db.commit()
    return room.tool_access
