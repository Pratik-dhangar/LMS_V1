"""
WebSocket endpoint and Protocol v1 handler for Live Session Studio v2.
Mounted at /ws/v2/{room_id}.
"""
import asyncio
import json
import logging
import math
import time
from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from app.core.config import settings
from app.protocol.generated import BoardObject, ErrorCode, MessageType, PeerState, Role
from app.protocol.models import validate_typed_message
from app.v2.auth import consume_ws_ticket, verify_room_token
from app.v2.logging_utils import v2_log
from app.v2.state import (
    ALLOWED_EPHEMERAL_TOPICS,
    LEARNER_ALLOWED_PATCH_KEYS,
    RTC_MAX_PAYLOAD_BYTES,
    SessionConnection,
    manager,
)

router = APIRouter()
logger = logging.getLogger(__name__)


def make_envelope(
    msg_type: str,
    payload: dict[str, Any],
    from_role: str | None = None,
    msg_id: str | None = None,
) -> dict[str, Any]:
    """Format an outbound message into standard Protocol v1 Envelope."""
    env: dict[str, Any] = {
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


def make_error(
    code: ErrorCode,
    message: str,
    msg_id: str | None = None,
    data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "code": code.value if hasattr(code, "value") else str(code),
        "message": message,
    }
    if data is not None:
        payload["data"] = data
    return make_envelope(
        msg_type=MessageType.error.value,
        payload=payload,
        msg_id=msg_id,
    )


async def _receive_with_heartbeat(websocket: WebSocket, conn: SessionConnection) -> dict[str, Any]:
    """Wait for a JSON message; on idle timeout send ping via writer queue and require pong/activity."""
    try:
        return dict(await asyncio.wait_for(websocket.receive_json(), timeout=settings.WS_HEARTBEAT_INTERVAL))
    except TimeoutError:
        await conn.send_json(
            make_envelope(MessageType.ephemeral.value, {"topic": "ping", "data": {}})
        )
        return dict(await asyncio.wait_for(websocket.receive_json(), timeout=settings.WS_HEARTBEAT_TIMEOUT))


@router.websocket("/ws/v2/{room_id}")
async def live_session_ws(
    websocket: WebSocket,
    room_id: str,
    ticket: str | None = Query(None),
    token: str | None = Query(None),
) -> None:
    """Protocol v1 WebSocket endpoint for strictly 1-to-1 Trainer and Learner sessions."""
    await websocket.accept()

    # 1. Authenticate via single-use ?ticket= (or ?token= ONLY when ENABLE_DEV_AUTH=true)
    claims: dict[str, Any] | None = None
    auth_err: str | None = None
    if ticket:
        claims, auth_err = consume_ws_ticket(ticket, expected_room_id=room_id)
    elif token and settings.ENABLE_DEV_AUTH:
        claims, auth_err = verify_room_token(token, expected_room_id=room_id)
    elif token and not settings.ENABLE_DEV_AUTH:
        auth_err = "Query token authentication is disabled; use ?ticket="
    else:
        auth_err = "Missing authentication ticket"

    if auth_err or not claims:
        await websocket.close(code=4401, reason=auth_err or "Unauthorized")
        return

    participant_role = str(claims["role"])
    participant_sub = str(claims["sub"])

    # 2. Load room lazily from DB (or cache)
    room_state = await manager.get_or_load_room(room_id)
    if not room_state:
        await websocket.close(code=4401, reason="Room not found")
        return

    if room_state.status == "ended":
        await websocket.close(code=4410, reason="Room has ended")
        return

    if participant_role == "learner" and room_state.admission_state == "rejected":
        await websocket.close(code=4401, reason="Learner was rejected")
        return

    # 3. Register connection (4409 if same sub reconnects; 4403 if different sub tries occupied slot)
    conn = await manager.connect(websocket, room_id, participant_role, participant_sub)
    if conn is None:
        return

    # 4. Initial handshake messages via bounded writer queue
    if participant_role == "learner" and room_state.admission_state == "waiting":
        await conn.send_json(
            make_envelope(
                MessageType.peer.value,
                {"role": Role.learner.value, "state": PeerState.waiting.value},
            )
        )
        await manager.send_to_peer(
            room_id,
            participant_role,
            make_envelope(
                MessageType.peer.value,
                {"role": Role.learner.value, "state": PeerState.waiting.value},
            ),
        )
    else:
        await conn.send_json(
            make_envelope(MessageType.snapshot.value, room_state.to_snapshot_payload())
        )
        peer_state = manager.get_peer_state(room_id, participant_role)
        if participant_role == "trainer" and peer_state == PeerState.connected and room_state.admission_state == "waiting":
            peer_state = PeerState.waiting
        peer_role = Role.learner if participant_role == "trainer" else Role.trainer
        await conn.send_json(
            make_envelope(
                MessageType.peer.value,
                {"role": peer_role.value, "state": peer_state.value},
            )
        )
        if peer_state == PeerState.connected:
            await manager.send_to_peer(
                room_id,
                participant_role,
                make_envelope(
                    MessageType.peer.value,
                    {"role": participant_role, "state": PeerState.connected.value},
                ),
            )

    # 5. Main message pump (no DB sessions held open across receive!)
    left = False
    try:
        while not conn.closed:
            try:
                data = await _receive_with_heartbeat(websocket, conn)
            except TimeoutError:
                v2_log(logger, logging.INFO, room_id, participant_role, "Heartbeat timeout; dropping socket")
                await websocket.close(code=4408, reason="Heartbeat timeout")
                break

            if data.get("type") == "ephemeral" and isinstance(data.get("payload"), dict) and data["payload"].get("topic") == "cursor":
                now = time.monotonic()
                while conn.cursor_times and conn.cursor_times[0] <= now - 1:
                    conn.cursor_times.popleft()
                if len(conn.cursor_times) >= 40:
                    continue
                conn.cursor_times.append(now)

            # Rate limit check
            allowed, emit_rate_err = conn.check_rate_limit()
            if not allowed:
                if emit_rate_err:
                    await conn.send_json(
                        make_error(ErrorCode.ERR_RATE_LIMITED, "Message rate limit exceeded")
                    )
                continue

            # Validate wire protocol
            try:
                envelope, validated_payload = validate_typed_message(data)
            except (ValidationError, ValueError, TypeError, KeyError) as val_err:
                await conn.send_json(
                    make_error(ErrorCode.ERR_INVALID_MESSAGE, f"Protocol validation error: {val_err}")
                )
                continue

            if room_state.status == "ended":
                await websocket.close(code=4410, reason="Room has ended")
                break

            msg_type = envelope.type
            client_id = envelope.id
            payload_dict: dict[str, Any] = dict(data.get("payload", {}))

            # Handle pong heartbeat silently
            if msg_type == MessageType.ephemeral and payload_dict.get("topic") == "pong":
                continue

            # Admission gate for waiting learner
            if participant_role == "learner" and room_state.admission_state != "admitted":
                await conn.send_json(
                    make_error(
                        ErrorCode.ERR_NOT_ADMITTED,
                        "Learner must be admitted by the trainer before sending messages",
                        client_id,
                    )
                )
                continue

            # Build outbound message ignoring any spoofed 'from' or 'role' in client payload
            outbound_msg: dict[str, Any] = {
                "v": 1,
                "type": msg_type.value,
                "ts": int(time.time() * 1000),
                "from": participant_role,
                "payload": payload_dict,
            }
            if client_id:
                outbound_msg["id"] = client_id

            tool_access = room_state.tool_access

            # ---------------- STROKE BEGIN ----------------
            if msg_type == MessageType.stroke_begin:
                if participant_role == "learner" and not tool_access.get("draw", True):
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "Drawing permission disabled", client_id)
                    )
                    continue
                if payload_dict["id"] in room_state.cleared_live_stroke_ids:
                    continue
                room_state.live_stroke_ids[participant_role] = payload_dict["id"]
                await manager.send_to_peer(room_id, participant_role, outbound_msg)

            # ---------------- STROKE POINTS ----------------
            elif msg_type == MessageType.stroke_points:
                if participant_role == "learner" and not tool_access.get("draw", True):
                    continue
                if payload_dict["id"] in room_state.cleared_live_stroke_ids:
                    continue
                await manager.send_to_peer(room_id, participant_role, outbound_msg)

            # ---------------- STROKE COMMIT ----------------
            elif msg_type == MessageType.stroke_commit:
                if participant_role == "learner" and not tool_access.get("draw", True):
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "Drawing permission disabled", client_id)
                    )
                    continue
                stroke_id = payload_dict["id"]
                if stroke_id in room_state.cleared_live_stroke_ids:
                    await conn.send_json(
                        make_envelope(MessageType.ack.value, {"id": stroke_id, "rev": room_state.rev}, msg_id=client_id)
                    )
                    continue
                if room_state.live_stroke_ids.get(participant_role) == stroke_id:
                    room_state.live_stroke_ids.pop(participant_role, None)
                saved_stroke, new_rev = room_state.commit_stroke(payload_dict, participant_role)
                outbound_msg["payload"] = saved_stroke
                await manager.send_to_peer(room_id, participant_role, outbound_msg)
                await conn.send_json(
                    make_envelope(
                        MessageType.ack.value,
                        {"id": saved_stroke["id"], "rev": new_rev},
                        msg_id=client_id,
                    )
                )

            elif msg_type == MessageType.stroke_edit:
                if participant_role != "trainer":
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "Only trainer can erase ink", client_id)
                    )
                    continue
                edit = validated_payload.model_dump(exclude_none=True)
                try:
                    strokes, applied = room_state.edit_strokes(
                        edit["removeIds"],
                        edit.get("restoreIds", []),
                        edit.get("fragments", []),
                    )
                except ValueError as exc:
                    await conn.send_json(make_error(ErrorCode.ERR_STALE_REVISION, str(exc), client_id))
                    continue
                if applied:
                    outbound_msg["payload"] = {"removeIds": edit["removeIds"], "strokes": strokes}
                    await conn.send_json(outbound_msg)
                    await manager.send_to_peer(room_id, participant_role, outbound_msg)
                await conn.send_json(
                    make_envelope(
                        MessageType.ack.value,
                        {"id": "stroke_edit", "rev": room_state.rev},
                        msg_id=client_id,
                    )
                )

            # ---------------- OBJECT ADD (Trainer only) ----------------
            elif msg_type == MessageType.object_add:
                if participant_role != "trainer":
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "Only trainer can add objects", client_id)
                    )
                    continue
                obj_dict = payload_dict["obj"]
                saved_obj, new_rev = room_state.add_object(obj_dict, sender_role=participant_role)
                outbound_msg["payload"] = {"obj": saved_obj}
                await manager.send_to_peer(room_id, participant_role, outbound_msg)
                await conn.send_json(
                    make_envelope(
                        MessageType.ack.value,
                        {"id": saved_obj["id"], "rev": new_rev},
                        msg_id=client_id,
                    )
                )

            # ---------------- OBJECT UPDATE ----------------
            elif msg_type == MessageType.object_update:
                if participant_role == "learner" and not tool_access.get("drag", True):
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "Dragging objects is disabled", client_id)
                    )
                    continue

                obj_id = str(payload_dict["id"])
                client_rev = int(payload_dict["rev"])
                patch = dict(payload_dict.get("patch", {}))
                allowed_keys = LEARNER_ALLOWED_PATCH_KEYS if participant_role == "learner" else None
                existing = room_state.objects.get(obj_id)
                if existing and existing.get("kind") in {"shape", "arrow", "text"}:
                    try:
                        BoardObject.model_validate({**existing, **patch})
                    except ValidationError:
                        await conn.send_json(make_error(ErrorCode.ERR_INVALID_MESSAGE, "Invalid object update", client_id))
                        continue

                _updated_obj, err_code, current_obj, obj_rev = room_state.update_object(
                    obj_id,
                    client_rev,
                    patch,
                    sender_role=participant_role,
                    allowed_keys=allowed_keys,
                )
                if err_code is not None:
                    err_data = (
                        {"obj": current_obj}
                        if (err_code == ErrorCode.ERR_STALE_REVISION and current_obj)
                        else None
                    )
                    await conn.send_json(
                        make_error(
                            err_code,
                            f"Object update rejected ({err_code.value}; current rev={obj_rev})",
                            client_id,
                            data=err_data,
                        )
                    )
                    continue

                outbound_msg["payload"]["rev"] = obj_rev
                await manager.send_to_peer(room_id, participant_role, outbound_msg)
                await conn.send_json(
                    make_envelope(
                        MessageType.ack.value,
                        {"id": obj_id, "rev": obj_rev},
                        msg_id=client_id,
                    )
                )

            # ---------------- OBJECT DELETE (Trainer only) ----------------
            elif msg_type == MessageType.object_delete:
                if participant_role != "trainer":
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "Only trainer can delete objects", client_id)
                    )
                    continue
                if "id" in payload_dict:
                    del_ids = [str(payload_dict["id"])]
                    ack_id = del_ids[0]
                    bucket_ids = room_state.delete_bucket(ack_id)
                else:
                    del_ids = [str(x) for x in payload_dict["ids"]]
                    ack_id = f"delete:{len(del_ids)}"
                    bucket_ids = None
                if bucket_ids is None:
                    room_state.delete_items(del_ids)
                    await manager.send_to_peer(room_id, participant_role, outbound_msg)
                elif bucket_ids:
                    outbound_msg["payload"] = {"ids": bucket_ids}
                    await conn.send_json(outbound_msg)
                    await manager.send_to_peer(room_id, participant_role, outbound_msg)
                await conn.send_json(
                    make_envelope(
                        MessageType.ack.value,
                        {"id": ack_id, "rev": room_state.rev},
                        msg_id=client_id,
                    )
                )

            # ---------------- RESTORE (Trainer only) ----------------
            elif msg_type == MessageType.restore:
                if participant_role != "trainer":
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "Only trainer can restore items", client_id)
                    )
                    continue
                restore_ids = [str(x) for x in payload_dict["ids"]]
                restored, new_rev = room_state.restore_items(restore_ids)
                restore_payload: dict[str, Any] = {"ids": restore_ids}
                if payload_dict.get("includeObjects") is True:
                    restore_payload["objects"] = [
                        room_state.objects[obj_id] for obj_id in restored if obj_id in room_state.objects
                    ]
                    outbound_msg["payload"] = restore_payload
                    await conn.send_json(outbound_msg)
                else:
                    outbound_msg["payload"] = restore_payload
                await manager.send_to_peer(room_id, participant_role, outbound_msg)
                await conn.send_json(
                    make_envelope(
                        MessageType.ack.value,
                        {"id": f"restore:{len(restore_ids)}", "rev": new_rev},
                        msg_id=client_id,
                    )
                )

            # ---------------- CLEAR (Trainer only) ----------------
            elif msg_type == MessageType.clear:
                if participant_role != "trainer":
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "Only trainer can clear the board", client_id)
                    )
                    continue
                scope = str(payload_dict["scope"])
                new_rev = room_state.clear_board(scope)
                await manager.send_to_peer(room_id, participant_role, outbound_msg)
                await conn.send_json(
                    make_envelope(
                        MessageType.ack.value,
                        {"id": f"clear:{scope}", "rev": new_rev},
                        msg_id=client_id,
                    )
                )

            # ---------------- VIEW UPDATE ----------------
            elif msg_type == MessageType.view_update:
                if any(key in payload_dict and not isinstance(payload_dict[key], bool) for key in ("force", "smooth")):
                    await conn.send_json(make_error(ErrorCode.ERR_INVALID_MESSAGE, "View flags must be booleans", client_id))
                    continue
                if participant_role == "learner" and payload_dict.get("force") is True:
                    await conn.send_json(make_error(ErrorCode.ERR_FORBIDDEN, "Only trainer can force a view", client_id))
                    continue
                if participant_role == "learner" and not tool_access.get("view", True):
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "View pan/zoom permission disabled", client_id)
                    )
                    continue
                room_state.update_view(payload_dict)
                await manager.send_to_peer(room_id, participant_role, outbound_msg)

            # ---------------- TOOL ACCESS (Trainer only) ----------------
            elif msg_type == MessageType.tool_access:
                if participant_role != "trainer":
                    await conn.send_json(
                        make_error(ErrorCode.ERR_FORBIDDEN, "Only trainer can modify tool access", client_id)
                    )
                    continue
                updated_access = room_state.update_tool_access(payload_dict)
                outbound_msg["payload"] = updated_access
                await manager.send_to_peer(room_id, participant_role, outbound_msg)
                await conn.send_json(
                    make_envelope(
                        MessageType.ack.value,
                        {"id": "tool_access", "rev": room_state.rev},
                        msg_id=client_id,
                    )
                )

            # ---------------- EPHEMERAL ----------------
            elif msg_type == MessageType.ephemeral:
                topic = str(payload_dict.get("topic", ""))
                ephemeral_data = payload_dict.get("data", {})
                allowed_topics = ALLOWED_EPHEMERAL_TOPICS.get(participant_role, frozenset())
                if topic not in allowed_topics:
                    await conn.send_json(
                        make_error(
                            ErrorCode.ERR_FORBIDDEN,
                            f"Topic '{topic}' is not permitted for role '{participant_role}'",
                            client_id,
                        )
                    )
                    continue

                if topic in {"cursor", "bring_view", "learner_signal", "signal", "signal_ack"}:
                    valid = isinstance(ephemeral_data, dict)
                    if valid and topic == "cursor":
                        cursor_state = ephemeral_data.get("state")
                        valid = isinstance(cursor_state, str) and cursor_state in {"move", "laser", "hide"}
                        if cursor_state != "hide":
                            valid = valid and all(
                                type(ephemeral_data.get(key)) in (int, float)
                                and math.isfinite(ephemeral_data[key]) and abs(ephemeral_data[key]) <= 1e9
                                for key in ("x", "y")
                            )
                        if participant_role == "learner" and cursor_state == "laser" and not tool_access.get("draw", True):
                            await conn.send_json(make_error(ErrorCode.ERR_FORBIDDEN, "Laser permission disabled", client_id))
                            continue
                    elif valid and topic == "bring_view":
                        valid = all(
                            type(ephemeral_data.get(key)) in (int, float) and math.isfinite(ephemeral_data[key])
                            for key in ("cx", "cy", "w", "h")
                        ) and ephemeral_data.get("w", 0) > 0 and ephemeral_data.get("h", 0) > 0
                    elif valid and topic == "learner_signal":
                        valid = isinstance(ephemeral_data.get("signal"), str) and ephemeral_data["signal"] in {"done", "help", "happy", "unsure"}
                    elif valid:
                        kind = ephemeral_data.get("kind")
                        valid = isinstance(kind, str) and kind in {"done", "help", "mood"}
                        if topic == "signal" and kind == "mood":
                            mood = ephemeral_data.get("mood")
                            valid = valid and isinstance(mood, str) and mood in {"happy", "okay", "sad", "tired"}
                    if not valid:
                        await conn.send_json(make_error(ErrorCode.ERR_INVALID_MESSAGE, "Invalid teaching event", client_id))
                        continue
                    allowed_keys = {
                        "cursor": {"x", "y", "state", "tool"},
                        "bring_view": {"cx", "cy", "w", "h"},
                        "learner_signal": {"signal"},
                        "signal": {"kind", "mood"},
                        "signal_ack": {"kind"},
                    }[topic]
                    ephemeral_data = {key: value for key, value in ephemeral_data.items() if key in allowed_keys}
                    ephemeral_data["displayName"] = (
                        room_state.learner_display_name or "Learner"
                        if participant_role == "learner" else "Trainer"
                    )
                    outbound_msg["payload"]["data"] = ephemeral_data
                    if topic == "signal":
                        kind = str(ephemeral_data["kind"])
                        now = time.monotonic()
                        if now - conn.signal_times.get(kind, -math.inf) < 3:
                            continue
                        conn.signal_times[kind] = now

                if topic == "media_state_peer" and (
                    not isinstance(ephemeral_data, dict)
                    or set(ephemeral_data) != {"mic", "camera"}
                    or not all(isinstance(value, bool) for value in ephemeral_data.values())
                ):
                    await conn.send_json(make_error(ErrorCode.ERR_INVALID_MESSAGE, "Invalid peer media state", client_id))
                    continue

                if topic.startswith("rtc_"):
                    payload_bytes = len(json.dumps(payload_dict, separators=(",", ":")).encode("utf-8"))
                    if payload_bytes > RTC_MAX_PAYLOAD_BYTES:
                        await conn.send_json(
                            make_error(
                                ErrorCode.ERR_INVALID_MESSAGE,
                                f"RTC payload for '{topic}' exceeds 16 KB limit",
                                client_id,
                            )
                        )
                        continue

                if topic == "calc_op" and participant_role == "learner":
                    calc_state = room_state.ephemeral_state.get("calculator", {})
                    if not bool(calc_state.get("allowed", False)):
                        await conn.send_json(
                            make_error(
                                ErrorCode.ERR_FORBIDDEN,
                                "Calculator operations are not allowed",
                                client_id,
                            )
                        )
                        continue

                if isinstance(ephemeral_data, dict):
                    room_state.update_ephemeral_state(topic, ephemeral_data)

                await manager.send_to_peer(room_id, participant_role, outbound_msg)

    except WebSocketDisconnect as exc:
        left = exc.code == 1000 and exc.reason == "left"
        v2_log(logger, logging.INFO, room_id, participant_role, "WebSocket disconnected")
    except Exception:  # noqa: BLE001
        v2_log(logger, logging.ERROR, room_id, participant_role, "Unexpected WebSocket error", exc_info=True)
    finally:
        await manager.disconnect(room_id, participant_role, conn, left=left)
