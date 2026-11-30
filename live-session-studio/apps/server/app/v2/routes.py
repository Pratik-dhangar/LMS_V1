"""
REST API routes for Live Session Studio v2.
Mounted at /api/v2.
"""
from typing import Optional
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.protocol.generated import Role
from app.v2 import persistence
from app.v2.auth import create_session_token

router = APIRouter(prefix="/api/v2", tags=["v2"])


class CreateRoomRequest(BaseModel):
    session_id: str
    trainer_id: str = "1"
    learner_id: Optional[str] = "2"


class TokenRequest(BaseModel):
    session_id: str
    role: Role
    user_id: str = "1"


@router.post("/rooms", status_code=status.HTTP_201_CREATED)
async def create_or_init_room(req: CreateRoomRequest, db: AsyncSession = Depends(get_db)):
    """Create or initialize a 1-to-1 live session room."""
    room = await persistence.get_or_create_room(req.session_id, db)
    return {
        "id": room.id,
        "session_id": room.session_id,
        "trainer_id": room.trainer_id,
        "learner_id": room.learner_id,
        "status": room.status,
        "rev": room.rev,
    }


@router.get("/rooms/{session_id}")
async def get_room(session_id: str, db: AsyncSession = Depends(get_db)):
    """Get room details and configuration."""
    room = await persistence.get_or_create_room(session_id, db)
    return {
        "id": room.id,
        "session_id": room.session_id,
        "trainer_id": room.trainer_id,
        "learner_id": room.learner_id,
        "status": room.status,
        "peer_state": room.peer_state,
        "view": room.view_rect,
        "tool_access": room.tool_access,
        "rev": room.rev,
    }


@router.get("/rooms/{session_id}/snapshot")
async def get_room_snapshot(session_id: str, db: AsyncSession = Depends(get_db)):
    """Fetch complete Protocol v1 SnapshotPayload for a room."""
    snapshot = await persistence.get_room_snapshot(session_id, db)
    return snapshot


@router.post("/auth/token")
async def generate_token(req: TokenRequest):
    """Generate signed JWT token for session participant."""
    token = create_session_token(req.session_id, req.role, req.user_id)
    return {
        "access_token": token,
        "token_type": "bearer",
        "role": req.role.value if hasattr(req.role, "value") else str(req.role),
        "session_id": req.session_id,
        "user_id": req.user_id,
    }
