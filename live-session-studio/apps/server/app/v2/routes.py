"""
REST API routes for Live Session Studio v2.
Mounted at /api/v2.
"""
import base64
import hashlib
import hmac
import json
import logging
import secrets
import time
import uuid
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from app.core.config import settings
from app.protocol.generated import MessageType, PeerState, Role
from app.v2 import persistence
from app.v2.auth import (
    JOIN_CODE_ALPHABET,
    JOIN_CODE_LENGTH,
    JOIN_CODE_TTL_SECONDS,
    WS_TICKET_TTL_SECONDS,
    check_join_rate_limit,
    create_room_token,
    create_ws_ticket,
    extract_bearer_token,
    generate_join_code,
    verify_room_token,
)
from app.v2.logging_utils import v2_log
from app.v2.state import manager
from app.v2.ws import make_envelope

router = APIRouter(prefix="/api/v2", tags=["v2"])
logger = logging.getLogger(__name__)


class CreateRoomRequest(BaseModel):
    roomId: str | None = None


class JoinRoomRequest(BaseModel):
    joinCode: str
    displayName: str = Field(default="Learner", max_length=100)


class RejoinRoomRequest(BaseModel):
    learnerToken: str | None = None


class DevTokenRequest(BaseModel):
    roomId: str
    role: Role


def _require_auth(
    room_id: str,
    authorization: str | None = None,
    token_query: str | None = None,
    required_role: str | None = None,
) -> dict[str, Any]:
    raw_token = extract_bearer_token(authorization) or token_query
    claims, err = verify_room_token(raw_token or "", expected_room_id=room_id)
    if err or not claims:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=err or "Invalid or missing token",
        )
    if required_role and claims.get("role") != required_role:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{required_role}' required",
        )
    return claims


@router.post("/rooms", status_code=status.HTTP_201_CREATED)
async def create_room(req: CreateRoomRequest | None = None) -> dict[str, Any]:
    """Create a new 1-to-1 live session room and issue trainerToken + learnerJoinCode."""
    room_id = (req.roomId if req and req.roomId else None) or f"room_{uuid.uuid4().hex[:12]}"
    join_code = generate_join_code()

    await persistence.create_room_in_db(room_id=room_id, join_code=join_code)
    manager.cache_new_room(room_id=room_id, join_code=join_code)

    trainer_token = create_room_token(room_id=room_id, role=Role.trainer, expires_minutes=480)
    v2_log(logger, logging.INFO, room_id, "trainer", "Room created")
    return {
        "roomId": room_id,
        "trainerToken": trainer_token,
        "learnerJoinCode": join_code,
    }


def _limit_join_attempts(request: Request, scope: str) -> None:
    client_ip = request.client.host if request.client else "unknown"
    if not check_join_rate_limit(client_ip, scope):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many join attempts; please wait and try again",
        )


@router.post("/rooms/join")
async def join_room_by_code(req: JoinRoomRequest, request: Request) -> dict[str, Any]:
    _limit_join_attempts(request, "join-by-code")
    code = req.joinCode.strip().upper()
    if len(code) != JOIN_CODE_LENGTH or any(char not in JOIN_CODE_ALPHABET for char in code):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid join code")
    room_id = await persistence.resolve_join_code(code, JOIN_CODE_TTL_SECONDS)
    if room_id is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid or expired join code")
    return {"roomId": room_id, **await _join_room(room_id, req)}


@router.post("/rooms/{room_id}/join")
async def join_room(room_id: str, req: JoinRoomRequest, request: Request) -> dict[str, Any]:
    """Join an existing room using learnerJoinCode; issues 4-hour learnerToken with stable sub."""
    _limit_join_attempts(request, room_id)
    return await _join_room(room_id, req)


async def _join_room(room_id: str, req: JoinRoomRequest) -> dict[str, Any]:
    room_state = await manager.get_or_load_room(room_id)
    if not room_state:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    if room_state.status == "ended":
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Room has ended")
    if time.time() - room_state.created_at_ts > JOIN_CODE_TTL_SECONDS:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Join code has expired")

    if room_state.admission_state == "admitted":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Learner already admitted; use /rejoin with existing learnerToken",
        )

    normalized_code = req.joinCode.strip().upper()
    if not normalized_code.isascii() or not secrets.compare_digest(normalized_code, room_state.join_code.upper()):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid join code")

    learner_sub = room_state.learner_id or str(uuid.uuid4())
    room_state.learner_id = learner_sub
    room_state.learner_display_name = req.displayName
    if room_state.admission_state == "rejected":
        room_state.admission_state = "waiting"
    room_state.mark_meta_updated()

    learner_token = create_room_token(
        room_id=room_id,
        role=Role.learner,
        sub=learner_sub,
        expires_minutes=240,  # 4 hours
        display_name=req.displayName,
    )
    v2_log(logger, logging.INFO, room_id, "learner", "Learner joined (state=%s)", room_state.admission_state)
    return {
        "learnerToken": learner_token,
        "state": room_state.admission_state,
    }


@router.post("/rooms/{room_id}/rejoin")
async def rejoin_room(
    room_id: str,
    req: RejoinRoomRequest | None = None,
    authorization: str | None = Header(None),
) -> dict[str, Any]:
    """Exchange a valid unexpired learnerToken for a fresh learnerToken with the same sub."""
    raw_token = extract_bearer_token(authorization) or (req.learnerToken if req else None)
    claims, err = verify_room_token(raw_token or "", expected_room_id=room_id)
    if err or not claims or claims.get("role") != "learner":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=err or "Valid learner token required",
        )

    room_state = await manager.get_or_load_room(room_id)
    if not room_state:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    if room_state.status == "ended":
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Room has ended")
    if room_state.admission_state == "rejected":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Learner was rejected")

    token_sub = str(claims["sub"])
    if room_state.learner_id and token_sub != room_state.learner_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Token sub does not match admitted learner")

    fresh_token = create_room_token(
        room_id=room_id,
        role=Role.learner,
        sub=token_sub,
        expires_minutes=240,
        display_name=room_state.learner_display_name,
    )
    v2_log(logger, logging.INFO, room_id, "learner", "Learner rejoined (state=%s)", room_state.admission_state)
    return {
        "learnerToken": fresh_token,
        "state": room_state.admission_state,
    }


@router.post("/rooms/{room_id}/ws-ticket")
async def issue_ws_ticket(
    room_id: str,
    authorization: str | None = Header(None),
) -> dict[str, Any]:
    """Issue a single-use 30-second WebSocket connection ticket from a room JWT."""
    claims = _require_auth(room_id, authorization=authorization)
    room_state = await manager.get_or_load_room(room_id)
    if not room_state:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    if room_state.status == "ended":
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Room has ended")

    if claims["role"] == "learner" and room_state.admission_state == "rejected":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Learner was rejected")

    ticket = create_ws_ticket(
        room_id=room_id,
        role=str(claims["role"]),
        sub=str(claims["sub"]),
    )
    v2_log(logger, logging.INFO, room_id, str(claims["role"]), "Issued single-use ws-ticket")
    return {
        "ticket": ticket,
        "expiresIn": int(WS_TICKET_TTL_SECONDS),
    }


@router.post("/rooms/{room_id}/admit")
async def admit_learner(
    room_id: str,
    authorization: str | None = Header(None),
) -> dict[str, Any]:
    """Admit waiting learner (trainer token required). Pushes snapshot to learner socket."""
    _require_auth(room_id, authorization=authorization, required_role="trainer")

    room_state = await manager.get_or_load_room(room_id)
    if not room_state:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    if room_state.status == "ended":
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Room has ended")

    room_state.admission_state = "admitted"
    room_state.mark_meta_updated()

    learner_conn = manager.get_conn(room_id, "learner")
    if learner_conn:
        await learner_conn.send_json(
            make_envelope(
                MessageType.peer.value,
                {"role": Role.learner.value, "state": PeerState.admitted.value},
            )
        )
        await learner_conn.send_json(
            make_envelope(MessageType.snapshot.value, room_state.to_snapshot_payload())
        )
        trainer_conn = manager.get_conn(room_id, "trainer")
        await learner_conn.send_json(make_envelope(
            MessageType.peer.value,
            {"role": Role.trainer.value, "state": manager.get_peer_state(room_id, "learner").value},
        ))
        if trainer_conn:
            await trainer_conn.send_json(
                make_envelope(
                    MessageType.peer.value,
                    {"role": Role.learner.value, "state": PeerState.connected.value},
                )
            )

    v2_log(logger, logging.INFO, room_id, "trainer", "Admitted learner")
    return {"roomId": room_id, "state": "admitted"}


@router.post("/rooms/{room_id}/reject")
async def reject_learner(
    room_id: str,
    authorization: str | None = Header(None),
) -> dict[str, Any]:
    """Reject waiting learner (trainer token required) and close learner socket."""
    _require_auth(room_id, authorization=authorization, required_role="trainer")

    room_state = await manager.get_or_load_room(room_id)
    if not room_state:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    if room_state.status == "ended":
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Room has ended")

    room_state.admission_state = "rejected"
    room_state.mark_meta_updated()
    await manager.close_role_socket(room_id, "learner", code=4403, reason="Rejected by trainer")

    v2_log(logger, logging.INFO, room_id, "trainer", "Rejected learner")
    return {"roomId": room_id, "state": "rejected"}


@router.post("/rooms/{room_id}/end")
async def end_room(
    room_id: str,
    authorization: str | None = Header(None),
) -> dict[str, Any]:
    """End session (trainer token required), flush state, close all sockets (4410), and evict."""
    _require_auth(room_id, authorization=authorization, required_role="trainer")

    room_state = await manager.get_or_load_room(room_id)
    if not room_state:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")

    room_state.status = "ended"
    room_state.mark_meta_updated()
    await manager.flush_room(room_id, force=True)
    await manager.close_all_sockets(room_id, code=4410, reason="Room ended")
    manager.evict_idle_rooms()

    v2_log(logger, logging.INFO, room_id, "trainer", "Room ended and evicted")
    return {"roomId": room_id, "status": "ended"}


@router.get("/rooms/{room_id}")
async def get_room(
    room_id: str,
    authorization: str | None = Header(None),
    token: str | None = Query(None),
) -> dict[str, Any]:
    """Get room details (valid token required)."""
    claims = _require_auth(room_id, authorization=authorization, token_query=token)

    room_state = await manager.get_or_load_room(room_id)
    if not room_state:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")

    v2_log(logger, logging.DEBUG, room_id, str(claims["role"]), "Fetched room info")
    return {
        "roomId": room_state.room_id,
        "status": room_state.status,
        "admissionState": room_state.admission_state,
        "createdAt": int(room_state.created_at_ts * 1000),
        "learnerName": room_state.learner_display_name if claims["role"] == "trainer" else None,
        "view": room_state.view_rect,
        "toolAccess": room_state.tool_access,
        "rev": room_state.rev,
    }


@router.get("/rooms/{room_id}/snapshot")
async def get_room_snapshot(
    room_id: str,
    authorization: str | None = Header(None),
    token: str | None = Query(None),
) -> dict[str, Any]:
    """Fetch complete Protocol v1 SnapshotPayload for a room (valid token required)."""
    claims = _require_auth(room_id, authorization=authorization, token_query=token)

    room_state = await manager.get_or_load_room(room_id)
    if not room_state:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")

    v2_log(logger, logging.DEBUG, room_id, str(claims["role"]), "Fetched room snapshot")
    return room_state.to_snapshot_payload()


@router.get("/ice-servers")
async def get_ice_servers(
    authorization: str | None = Header(None),
) -> dict[str, Any]:
    """
    Return WebRTC ICE servers using TURN REST ephemeral HMAC-SHA1 credentials.
    Requires a valid room token in the Authorization header.
    """
    raw_token = extract_bearer_token(authorization)
    claims, err = verify_room_token(raw_token or "")
    if err or not claims:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=err or "Invalid or missing token",
        )

    room_id = str(claims["roomId"])
    role = str(claims["role"])
    turn_urls_raw = settings.TURN_URLS.strip()
    turn_secret = settings.TURN_SECRET.strip()

    if not turn_urls_raw or not turn_secret:
        v2_log(logger, logging.WARNING, room_id, role, "TURN_URLS/TURN_SECRET unset; returning STUN-only ICE servers")
        return {"iceServers": settings.ICE_SERVERS}

    turn_urls: list[str]
    if turn_urls_raw.startswith("["):
        turn_urls = [str(u) for u in json.loads(turn_urls_raw)]
    else:
        turn_urls = [u.strip() for u in turn_urls_raw.split(",") if u.strip()]

    expiry = int(time.time()) + int(settings.TURN_TTL_SECONDS)
    username = f"{expiry}:{room_id}"
    digest = hmac.new(
        turn_secret.encode("utf-8"),
        username.encode("utf-8"),
        hashlib.sha1,
    ).digest()
    credential = base64.b64encode(digest).decode("ascii")

    ice_servers: list[dict[str, Any]] = list(settings.ICE_SERVERS)
    ice_servers.append(
        {
            "urls": turn_urls,
            "username": username,
            "credential": credential,
        }
    )
    v2_log(logger, logging.DEBUG, room_id, role, "Issued TURN REST ICE credentials")
    return {"iceServers": ice_servers}


@router.post("/auth/token")
async def generate_dev_token(req: DevTokenRequest) -> dict[str, Any]:
    """Dev-only token generator, gated behind ENABLE_DEV_AUTH (default false)."""
    if not settings.ENABLE_DEV_AUTH:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    token = create_room_token(room_id=req.roomId, role=req.role, expires_minutes=240)
    return {
        "access_token": token,
        "token_type": "bearer",
        "role": req.role.value if hasattr(req.role, "value") else str(req.role),
        "roomId": req.roomId,
    }
