"""
WebSocket endpoint and Protocol v1 handler for Live Session Studio v2.
Mounted at /ws/v2/{session_id}.
"""
import logging
import time
from typing import Optional
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query
from pydantic import ValidationError

from app.db.session import AsyncSessionLocal
from app.protocol.generated import (
    ErrorCode,
    MessageType,
    PeerState,
    Role,
)
from app.protocol.models import validate_typed_message
from app.v2.auth import resolve_participant_identity
from app.v2.state import manager, ALLOWED_EPHEMERAL_TOPICS
from app.v2 import persistence

router = APIRouter()
logger = logging.getLogger(__name__)


def make_envelope(msg_type: str, payload: dict, from_role: Optional[str] = None, msg_id: Optional[str] = None) -> dict:
    """Format an outbound message into standard Protocol v1 Envelope."""
    env = {
        "v": 1,
        "type": msg_type,
        "ts": int(time.time() * 1000),
        "payload": payload,
    }
    if from_role:
        env["from"] = from_role
    if msg_id:
        env["id"] = msg_id
    return env


def make_error(code: ErrorCode, message: str, msg_id: Optional[str] = None) -> dict:
    return make_envelope(
        msg_type=MessageType.error.value,
        payload={"code": code.value if hasattr(code, "value") else str(code), "message": message},
        msg_id=msg_id,
    )


@router.websocket("/ws/v2/{session_id}")
async def live_session_ws(
    websocket: WebSocket,
    session_id: str,
    token: Optional[str] = Query(None),
    role: Optional[str] = Query(None),
    user_id: Optional[str] = Query(None),
):
    """Protocol v1 WebSocket endpoint for strictly 1-to-1 Trainer and Learner sessions."""
    await websocket.accept()

    # 1. Authenticate identity
    participant_role, participant_id, auth_err = resolve_participant_identity(
        token=token,
        role_param=role,
        user_id_param=user_id,
        session_id=session_id,
    )

    if auth_err or not participant_role:
        err_msg = make_error(ErrorCode.ERR_FORBIDDEN, auth_err or "Authentication failed")
        await websocket.send_json(err_msg)
        await websocket.close(code=4003, reason=auth_err or "Forbidden")
        return

    # 2. Register connection
    conn = await manager.connect(websocket, session_id, participant_role, participant_id)

    # 3. Load snapshot from database
    async with AsyncSessionLocal() as db:
        room = await persistence.get_or_create_room(session_id, db)
        snapshot_data = await persistence.get_room_snapshot(session_id, db)

    # 4. Send initial snapshot to connecting client
    snapshot_msg = make_envelope(MessageType.snapshot.value, snapshot_data)
    await websocket.send_json(snapshot_msg)

    # 5. Send peer state to client
    peer_state = manager.get_peer_state(session_id, participant_role)
    peer_role = Role.learner if participant_role == "trainer" else Role.trainer
    await websocket.send_json(make_envelope(
        MessageType.peer.value,
        {"role": peer_role.value, "state": peer_state.value},
    ))

    # 6. Notify peer if online
    if peer_state == PeerState.connected:
        await manager.send_to_peer(
            session_id,
            participant_role,
            make_envelope(MessageType.peer.value, {"role": participant_role, "state": PeerState.connected.value}),
        )

    # 7. Main message pump
    try:
        while True:
            data = await websocket.receive_json()

            # Rate limiting
            if not conn.check_rate_limit():
                await websocket.send_json(make_error(ErrorCode.ERR_RATE_LIMITED, "Message rate limit exceeded"))
                continue

            # Validate wire protocol
            try:
                envelope, payload = validate_typed_message(data)
            except (ValidationError, Exception) as val_err:
                await websocket.send_json(make_error(ErrorCode.ERR_INVALID_MESSAGE, f"Protocol validation error: {val_err}"))
                continue

            msg_type = envelope.type
            client_id = envelope.id
            outbound_msg = {
                "v": 1,
                "type": msg_type.value,
                "ts": int(time.time() * 1000),
                "from": participant_role,
                "payload": data.get("payload", {}),
            }
            if client_id:
                outbound_msg["id"] = client_id

            async with AsyncSessionLocal() as db:
                current_room = await persistence.get_or_create_room(session_id, db)
                tool_access = current_room.tool_access or persistence.DEFAULT_TOOL_ACCESS

                # ---------------- STROKE BEGIN ----------------
                if msg_type == MessageType.stroke_begin:
                    if participant_role == "learner" and not tool_access.get("draw", True):
                        await websocket.send_json(make_error(ErrorCode.ERR_FORBIDDEN, "Drawing tool is disabled", client_id))
                        continue
                    await manager.send_to_peer(session_id, participant_role, outbound_msg)

                # ---------------- STROKE POINTS ----------------
                elif msg_type == MessageType.stroke_points:
                    if participant_role == "learner" and not tool_access.get("draw", True):
                        continue
                    await manager.send_to_peer(session_id, participant_role, outbound_msg)

                # ---------------- STROKE COMMIT ----------------
                elif msg_type == MessageType.stroke_commit:
                    if participant_role == "learner" and not tool_access.get("draw", True):
                        await websocket.send_json(make_error(ErrorCode.ERR_FORBIDDEN, "Drawing tool is disabled", client_id))
                        continue
                    saved_stroke, new_rev = await persistence.commit_stroke(
                        session_id, data["payload"], participant_role, db
                    )
                    outbound_msg["payload"] = saved_stroke
                    await manager.send_to_peer(session_id, participant_role, outbound_msg)
                    await websocket.send_json(make_envelope(
                        MessageType.ack.value,
                        {"id": saved_stroke["id"], "rev": new_rev},
                        msg_id=client_id,
                    ))

                # ---------------- OBJECT ADD ----------------
                elif msg_type == MessageType.object_add:
                    if participant_role == "learner" and not tool_access.get("select", True):
                        await websocket.send_json(make_error(ErrorCode.ERR_FORBIDDEN, "Adding objects is disabled", client_id))
                        continue
                    obj_dict = data["payload"]["obj"]
                    saved_obj, new_rev = await persistence.add_board_object(session_id, obj_dict, db)
                    outbound_msg["payload"]["obj"] = saved_obj
                    await manager.send_to_peer(session_id, participant_role, outbound_msg)
                    await websocket.send_json(make_envelope(
                        MessageType.ack.value,
                        {"id": saved_obj["id"], "rev": new_rev},
                        msg_id=client_id,
                    ))

                # ---------------- OBJECT UPDATE ----------------
                elif msg_type == MessageType.object_update:
                    if participant_role == "learner" and not tool_access.get("drag", True):
                        await websocket.send_json(make_error(ErrorCode.ERR_FORBIDDEN, "Dragging objects is disabled", client_id))
                        continue
                    update_pl = data["payload"]
                    obj_id = update_pl["id"]
                    client_rev = int(update_pl["rev"])
                    patch = update_pl.get("patch", {})

                    updated_obj, err_code, obj_rev = await persistence.update_board_object(
                        session_id, obj_id, client_rev, patch, db
                    )
                    if err_code:
                        await websocket.send_json(make_error(
                            err_code,
                            f"Revision {client_rev} is stale or object not found (current rev={obj_rev})",
                            client_id,
                        ))
                        continue

                    outbound_msg["payload"]["rev"] = obj_rev
                    await manager.send_to_peer(session_id, participant_role, outbound_msg)
                    await websocket.send_json(make_envelope(
                        MessageType.ack.value,
                        {"id": obj_id, "rev": obj_rev},
                        msg_id=client_id,
                    ))

                # ---------------- OBJECT DELETE ----------------
                elif msg_type == MessageType.object_delete:
                    if participant_role == "learner" and not tool_access.get("select", True):
                        await websocket.send_json(make_error(ErrorCode.ERR_FORBIDDEN, "Object manipulation is disabled", client_id))
                        continue
                    obj_id = data["payload"]["id"]
                    _, new_rev = await persistence.delete_board_object(session_id, obj_id, db)
                    await manager.send_to_peer(session_id, participant_role, outbound_msg)
                    await websocket.send_json(make_envelope(
                        MessageType.ack.value,
                        {"id": obj_id, "rev": new_rev},
                        msg_id=client_id,
                    ))

                # ---------------- VIEW UPDATE ----------------
                elif msg_type == MessageType.view_update:
                    await persistence.update_view_rect(session_id, data["payload"], db)
                    await manager.send_to_peer(session_id, participant_role, outbound_msg)

                # ---------------- TOOL ACCESS ----------------
                elif msg_type == MessageType.tool_access:
                    if participant_role != "trainer":
                        await websocket.send_json(make_error(ErrorCode.ERR_FORBIDDEN, "Only trainer can modify tool access", client_id))
                        continue
                    updated_access = await persistence.update_tool_access(session_id, data["payload"], db)
                    outbound_msg["payload"] = updated_access
                    await manager.send_to_peer(session_id, participant_role, outbound_msg)
                    await websocket.send_json(make_envelope(
                        MessageType.ack.value,
                        {"id": "tool_access", "rev": current_room.rev or 0},
                        msg_id=client_id,
                    ))

                # ---------------- EPHEMERAL ----------------
                elif msg_type == MessageType.ephemeral:
                    topic = data["payload"].get("topic")
                    allowed_topics = ALLOWED_EPHEMERAL_TOPICS.get(participant_role, set())
                    if topic not in allowed_topics:
                        await websocket.send_json(make_error(
                            ErrorCode.ERR_FORBIDDEN,
                            f"Topic '{topic}' is not permitted for role '{participant_role}'",
                            client_id,
                        ))
                        continue
                    await manager.send_to_peer(session_id, participant_role, outbound_msg)

    except WebSocketDisconnect:
        logger.info(f"[{session_id}] WebSocket disconnected for {participant_role}")
    except Exception as exc:
        logger.error(f"[{session_id}] Unexpected WebSocket error: {exc}", exc_info=True)
    finally:
        await manager.disconnect(session_id, participant_role)
        # Notify peer that this user is disconnected
        await manager.send_to_peer(
            session_id,
            participant_role,
            make_envelope(MessageType.peer.value, {"role": participant_role, "state": PeerState.disconnected.value}),
        )
