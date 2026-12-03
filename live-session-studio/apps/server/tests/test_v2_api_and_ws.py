"""
Comprehensive integration tests for Live Session Studio v2:
- Hardened JWT auth, room lifecycle (create, join, admit, reject, end)
- WebSocket handshake codes (4401, 4409, 4410) & admission gate (ERR_NOT_ADMITTED)
- Permission matrix for trainer & learner
- Write-behind batching (1000 strokes < 10 commits via SQLAlchemy event listener)
- Soft delete, stale rev returning current object, rate limiting, ICE TURN REST, heartbeat
"""
import base64
import hashlib
import hmac
import time
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from jose import jwt
from sqlalchemy import event
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.core.config import settings
from app.db.session import engine
from app.v2.state import manager
from main import app


def _create_room(client: TestClient) -> tuple[str, str, str]:
    res = client.post("/api/v2/rooms")
    assert res.status_code == 201
    data = res.json()
    return data["roomId"], data["trainerToken"], data["learnerJoinCode"]


def _join_and_admit(client: TestClient, display_name: str = "Alice") -> tuple[str, str, str, str]:
    room_id, trainer_token, join_code = _create_room(client)
    j_res = client.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": join_code, "displayName": display_name},
    )
    assert j_res.status_code == 200
    learner_token = j_res.json()["learnerToken"]
    assert j_res.json()["state"] == "waiting"

    a_res = client.post(
        f"/api/v2/rooms/{room_id}/admit",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    assert a_res.status_code == 200
    assert a_res.json()["state"] == "admitted"
    return room_id, trainer_token, learner_token, join_code


def _ws_url(client: TestClient, room_id: str, token: str) -> str:
    res = client.post(
        f"/api/v2/rooms/{room_id}/ws-ticket",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200, res.text
    ticket = res.json()["ticket"]
    return f"/ws/v2/{room_id}?ticket={ticket}"


def _assert_ws_closes_with(client: TestClient, url: str, expected_code: int) -> None:
    with (
        pytest.raises(WebSocketDisconnect) as exc_info,
        client.websocket_connect(url) as ws,
    ):
        ws.receive_json()
    assert exc_info.value.code == expected_code


def test_trainer_sees_disconnected_when_learner_is_absent() -> None:
    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)
    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
        assert ws.receive_json()['type'] == 'snapshot'
        peer = ws.receive_json()
        assert peer['type'] == 'peer'
        assert peer['payload'] == {'role': 'learner', 'state': 'disconnected'}


# ---------------- 1. TOKEN & AUTH HARDENING ----------------

def test_token_missing_malformed_expired_wrong_room():
    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)
    other_room_id, _, _ = _create_room(client)

    # Missing token -> 4401
    _assert_ws_closes_with(client, f"/ws/v2/{room_id}", 4401)

    # Query param role=trainer without token -> ignored, closes with 4401
    _assert_ws_closes_with(client, f"/ws/v2/{room_id}?role=trainer&user_id=1", 4401)

    # ?token= rejected when ENABLE_DEV_AUTH is false -> closes with 4401
    _assert_ws_closes_with(client, f"/ws/v2/{room_id}?token={trainer_token}", 4401)

    # Malformed ticket -> 4401
    _assert_ws_closes_with(client, f"/ws/v2/{room_id}?ticket=not.a.ticket", 4401)

    # Expired token cannot obtain ws-ticket (401)
    expired_payload = {
        "roomId": room_id,
        "role": "trainer",
        "sub": "trainer_1",
        "exp": int((datetime.now(UTC) - timedelta(minutes=5)).timestamp()),
    }
    expired_token = jwt.encode(expired_payload, settings.JWT_SECRET, algorithm="HS256")
    exp_res = client.post(
        f"/api/v2/rooms/{room_id}/ws-ticket",
        headers={"Authorization": f"Bearer {expired_token}"},
    )
    assert exp_res.status_code == 401

    # Wrong room token cannot obtain ticket for other_room_id (401)
    wrong_res = client.post(
        f"/api/v2/rooms/{other_room_id}/ws-ticket",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    assert wrong_res.status_code == 401


def test_dev_auth_endpoint_disabled_by_default():
    client = TestClient(app)
    res = client.post("/api/v2/auth/token", json={"roomId": "r1", "role": "trainer"})
    assert res.status_code == 404


def test_query_role_and_payload_role_spoof_ignored():
    client = TestClient(app)
    room_id, _, learner_token, _ = _join_and_admit(client)

    # Learner connects with ?role=trainer query param appended; ticket role=learner must win
    with client.websocket_connect(f"{_ws_url(client, room_id, learner_token)}&role=trainer") as ws:
        snap = ws.receive_json()
        assert snap["type"] == "snapshot"
        peer = ws.receive_json()
        assert peer["type"] == "peer"

        # Learner spoofs from="trainer" in envelope to call tool_access -> ERR_FORBIDDEN
        ws.send_json({
            "v": 1,
            "type": "tool_access",
            "from": "trainer",
            "ts": int(time.time() * 1000),
            "payload": {"select": True, "drag": True, "draw": True, "view": True},
        })
        err = ws.receive_json()
        assert err["type"] == "error"
        assert err["payload"]["code"] == "ERR_FORBIDDEN"


# ---------------- 2. ADMISSION LIFECYCLE ----------------

def test_waiting_learner_gets_err_not_admitted_then_snapshot_on_admit():
    client_t = TestClient(app)
    client_l = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client_t)

    j_res = client_l.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": join_code, "displayName": "Bob"},
    )
    assert j_res.status_code == 200
    learner_token = j_res.json()["learnerToken"]

    with client_l.websocket_connect(_ws_url(client_l, room_id, learner_token)) as l_ws:
        # Waiting learner receives ONLY peer message, NOT snapshot
        first = l_ws.receive_json()
        assert first["type"] == "peer"
        assert first["payload"]["state"] == "waiting"

        # Waiting learner sends stroke_commit -> ERR_NOT_ADMITTED
        l_ws.send_json({
            "v": 1,
            "type": "stroke_commit",
            "ts": int(time.time() * 1000),
            "payload": {"id": f"s_{uuid.uuid4().hex[:6]}", "pts": [0.0, 0.0, 5.0, 5.0], "color": "#000", "width": 2.0},
        })
        err1 = l_ws.receive_json()
        assert err1["type"] == "error"
        assert err1["payload"]["code"] == "ERR_NOT_ADMITTED"

        # Waiting learner sends object_add -> ERR_NOT_ADMITTED
        l_ws.send_json({
            "v": 1,
            "type": "object_add",
            "ts": int(time.time() * 1000),
            "payload": {
                "obj": {"id": "o1", "kind": "text", "x": 0, "y": 0, "w": 100, "h": 40, "z": 1, "rev": 1, "text": "hi", "fontSize": 14, "color": "#000"}
            },
        })
        err2 = l_ws.receive_json()
        assert err2["type"] == "error"
        assert err2["payload"]["code"] == "ERR_NOT_ADMITTED"

        # Trainer admits learner
        admit_res = client_t.post(
            f"/api/v2/rooms/{room_id}/admit",
            headers={"Authorization": f"Bearer {trainer_token}"},
        )
        assert admit_res.status_code == 200

        # Learner now receives peer admitted + snapshot
        admitted_msg = l_ws.receive_json()
        assert admitted_msg["type"] == "peer"
        assert admitted_msg["payload"]["state"] == "admitted"

        snap_msg = l_ws.receive_json()
        assert snap_msg["type"] == "snapshot"
        assert "objects" in snap_msg["payload"]


def test_reject_closes_learner_socket_and_end_closes_with_4410():
    client_t = TestClient(app)
    client_l = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client_t)

    j_res = client_l.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": join_code, "displayName": "Eve"},
    )
    learner_token = j_res.json()["learnerToken"]

    # Reject closes learner socket
    with client_l.websocket_connect(_ws_url(client_l, room_id, learner_token)) as l_ws:
        l_ws.receive_json()  # peer waiting
        rej_res = client_t.post(
            f"/api/v2/rooms/{room_id}/reject",
            headers={"Authorization": f"Bearer {trainer_token}"},
        )
        assert rej_res.status_code == 200
        with pytest.raises(WebSocketDisconnect) as exc_info:
            l_ws.receive_json()
        assert exc_info.value.code == 4403

    ticket_after_reject = client_l.post(
        f"/api/v2/rooms/{room_id}/ws-ticket", headers={"Authorization": f"Bearer {learner_token}"},
    )
    assert ticket_after_reject.status_code == 403
    assert "ticket" not in ticket_after_reject.json()

    # End closes trainer socket with 4410 and subsequent connects close with 4410
    with client_t.websocket_connect(_ws_url(client_t, room_id, trainer_token)) as t_ws:
        t_ws.receive_json()  # snapshot
        t_ws.receive_json()  # peer
        end_res = client_t.post(
            f"/api/v2/rooms/{room_id}/end",
            headers={"Authorization": f"Bearer {trainer_token}"},
        )
        assert end_res.status_code == 200
        with pytest.raises(WebSocketDisconnect) as exc_end:
            t_ws.receive_json()
        assert exc_end.value.code == 4410

    # Ended room refuses new ws-ticket with 410
    ended_ticket = client_t.post(
        f"/api/v2/rooms/{room_id}/ws-ticket",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    assert ended_ticket.status_code == 410


# ---------------- 3. PERMISSION MATRIX ----------------

def test_permission_matrix_for_learner():
    client_t = TestClient(app)
    client_l = TestClient(app)
    room_id, trainer_token, learner_token, _ = _join_and_admit(client_t)

    obj_id = f"txt_{uuid.uuid4().hex[:8]}"

    with client_t.websocket_connect(_ws_url(client_t, room_id, trainer_token)) as t_ws:
        t_ws.receive_json()  # snapshot
        t_ws.receive_json()  # peer

        with client_l.websocket_connect(_ws_url(client_l, room_id, learner_token)) as l_ws:
            l_ws.receive_json()  # snapshot
            l_ws.receive_json()  # peer
            t_ws.receive_json()  # peer connected

            # Trainer adds an object
            t_ws.send_json({
                "v": 1,
                "type": "object_add",
                "ts": int(time.time() * 1000),
                "payload": {
                    "obj": {
                        "id": obj_id, "kind": "text", "x": 10.0, "y": 20.0,
                        "w": 120.0, "h": 40.0, "z": 1, "rev": 1,
                        "text": "Hello", "fontSize": 16, "color": "#111",
                    }
                },
            })
            assert t_ws.receive_json()["type"] == "ack"
            assert l_ws.receive_json()["type"] == "object_add"

            # 1. Learner object_add -> always ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "object_add",
                "ts": int(time.time() * 1000),
                "payload": {
                    "obj": {"id": "bad_obj", "kind": "text", "x": 0, "y": 0, "w": 50, "h": 50, "z": 1, "rev": 1, "text": "x", "fontSize": 12, "color": "#000"}
                },
            })
            assert l_ws.receive_json()["payload"]["code"] == "ERR_FORBIDDEN"

            # 2. Learner object_delete -> always ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "object_delete",
                "ts": int(time.time() * 1000),
                "payload": {"id": obj_id},
            })
            assert l_ws.receive_json()["payload"]["code"] == "ERR_FORBIDDEN"

            # 3. Learner tool_access -> always ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "tool_access",
                "ts": int(time.time() * 1000),
                "payload": {"select": True, "drag": True, "draw": True, "view": True},
            })
            assert l_ws.receive_json()["payload"]["code"] == "ERR_FORBIDDEN"

            # 4. Learner object_update on disallowed field (text / w) -> ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "object_update",
                "ts": int(time.time() * 1000),
                "payload": {"id": obj_id, "rev": 1, "patch": {"w": 999.0}},
            })
            assert l_ws.receive_json()["payload"]["code"] == "ERR_FORBIDDEN"

            # 5. Learner object_update on x, y, bucketId when drag=true -> allowed
            l_ws.send_json({
                "v": 1,
                "type": "object_update",
                "ts": int(time.time() * 1000),
                "payload": {"id": obj_id, "rev": 1, "patch": {"x": 55.0, "y": 65.0, "bucketId": None}},
            })
            ack_move = l_ws.receive_json()
            assert ack_move["type"] == "ack"
            assert ack_move["payload"]["rev"] == 2
            assert t_ws.receive_json()["type"] == "object_update"

            # 6. Trainer disables draw, drag, view
            t_ws.send_json({
                "v": 1,
                "type": "tool_access",
                "ts": int(time.time() * 1000),
                "payload": {"select": False, "drag": False, "draw": False, "view": False},
            })
            assert t_ws.receive_json()["type"] == "ack"
            assert l_ws.receive_json()["type"] == "tool_access"

            # Learner draw=false -> ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "ts": int(time.time() * 1000),
                "payload": {"id": f"s_{uuid.uuid4().hex[:6]}", "pts": [0.0, 0.0, 10.0, 10.0], "color": "#000", "width": 2.0},
            })
            assert l_ws.receive_json()["payload"]["code"] == "ERR_FORBIDDEN"

            # Learner drag=false -> ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "object_update",
                "ts": int(time.time() * 1000),
                "payload": {"id": obj_id, "rev": 2, "patch": {"x": 80.0}},
            })
            assert l_ws.receive_json()["payload"]["code"] == "ERR_FORBIDDEN"

            # Learner view=false -> ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "view_update",
                "ts": int(time.time() * 1000),
                "payload": {"cx": 0.0, "cy": 0.0, "w": 800.0, "h": 600.0},
            })
            assert l_ws.receive_json()["payload"]["code"] == "ERR_FORBIDDEN"

            # 7. Ephemeral outside learner allowlist (stopwatch) -> ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "ephemeral",
                "ts": int(time.time() * 1000),
                "payload": {"topic": "stopwatch", "data": {"action": "start"}},
            })
            assert l_ws.receive_json()["payload"]["code"] == "ERR_FORBIDDEN"

            # Trainer re-enables draw -> learner stroke_commit accepted
            t_ws.send_json({
                "v": 1,
                "type": "tool_access",
                "ts": int(time.time() * 1000),
                "payload": {"select": False, "drag": False, "draw": True, "view": False},
            })
            assert t_ws.receive_json()["type"] == "ack"
            assert l_ws.receive_json()["type"] == "tool_access"

            s_id = f"ls_{uuid.uuid4().hex[:6]}"
            l_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "ts": int(time.time() * 1000),
                "payload": {"id": s_id, "pts": [0.0, 0.0, 20.0, 20.0], "color": "#00f", "width": 2.0},
            })
            assert l_ws.receive_json()["type"] == "ack"
            assert t_ws.receive_json()["type"] == "stroke_commit"


# ---------------- 4. REPLACE ON RECONNECT & SNAPSHOT RELOAD ----------------

def test_replace_on_reconnect_closes_old_with_4409():
    client1 = TestClient(app)
    client2 = TestClient(app)
    room_id, trainer_token, _ = _create_room(client1)

    with client1.websocket_connect(_ws_url(client1, room_id, trainer_token)) as ws1:
        assert ws1.receive_json()["type"] == "snapshot"
        assert ws1.receive_json()["type"] == "peer"

        with client2.websocket_connect(_ws_url(client2, room_id, trainer_token)) as ws2:
            assert ws2.receive_json()["type"] == "snapshot"
            with pytest.raises(WebSocketDisconnect) as exc_info:
                ws1.receive_json()
            assert exc_info.value.code == 4409


def test_reconnect_snapshot_and_db_reload_for_learner_strokes_and_soft_delete():
    import asyncio
    client_t = TestClient(app)
    client_l = TestClient(app)
    room_id, trainer_token, learner_token, _ = _join_and_admit(client_t)

    t_stroke_id = f"ts_{uuid.uuid4().hex[:8]}"
    l_stroke_id = f"ls_{uuid.uuid4().hex[:8]}"
    deleted_stroke_id = f"ds_{uuid.uuid4().hex[:8]}"

    with client_t.websocket_connect(_ws_url(client_t, room_id, trainer_token)) as t_ws:
        t_ws.receive_json()  # snapshot
        t_ws.receive_json()  # peer

        # Trainer draws two strokes and soft-deletes one
        for sid in (t_stroke_id, deleted_stroke_id):
            t_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "ts": int(time.time() * 1000),
                "payload": {"id": sid, "pts": [0.0, 0.0, 50.0, 50.0], "color": "#111", "width": 2.0},
            })
            assert t_ws.receive_json()["type"] == "ack"

        t_ws.send_json({
            "v": 1,
            "type": "object_delete",
            "ts": int(time.time() * 1000),
            "payload": {"id": deleted_stroke_id},
        })
        assert t_ws.receive_json()["type"] == "ack"

        # Learner draws a stroke
        with client_l.websocket_connect(_ws_url(client_l, room_id, learner_token)) as l_ws:
            l_ws.receive_json()  # snapshot
            l_ws.receive_json()  # peer
            t_ws.receive_json()  # peer connected

            l_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "ts": int(time.time() * 1000),
                "payload": {"id": l_stroke_id, "pts": [5.0, 5.0, 25.0, 25.0], "color": "#0a0", "width": 3.0},
            })
            assert l_ws.receive_json()["type"] == "ack"
            assert t_ws.receive_json()["type"] == "stroke_commit"

    # Flush to DB and clear in-memory cache to prove DB reload works
    asyncio.run(manager.flush_room(room_id))
    manager.clear_room_cache(room_id)

    with client_t.websocket_connect(_ws_url(client_t, room_id, trainer_token)) as t_ws2:
        snap = t_ws2.receive_json()
        assert snap["type"] == "snapshot"
        stroke_ids = {s["id"] for s in snap["payload"]["strokes"]}
        assert t_stroke_id in stroke_ids
        assert l_stroke_id in stroke_ids
        assert deleted_stroke_id not in stroke_ids


# ---------------- 5. BATCHING (1000 STROKES < 10 COMMITS) ----------------

def test_batching_1000_strokes_under_10_db_commits(monkeypatch: pytest.MonkeyPatch):
    from app.v2 import state as state_mod

    monkeypatch.setattr(state_mod, "RATE_LIMIT_MAX_MESSAGES", 2000)
    commit_count = 0

    def _on_commit(_session_or_conn) -> None:
        nonlocal commit_count
        commit_count += 1

    event.listen(engine.sync_engine, "commit", _on_commit)
    try:
        with TestClient(app) as client:
            room_id, trainer_token, _ = _create_room(client)
            commit_count = 0  # Reset after room creation

            with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
                ws.receive_json()  # snapshot
                ws.receive_json()  # peer

                for i in range(1000):
                    ws.send_json({
                        "v": 1,
                        "type": "stroke_commit",
                        "id": f"m_{i}",
                        "ts": 1732958400000 + i,
                        "payload": {
                            "id": f"burst_{room_id}_{i}",
                            "pts": [0.0, 0.0, float(i), float(i)],
                            "color": "#000",
                            "width": 2.0,
                        },
                    })
                for _ in range(1000):
                    ack = ws.receive_json()
                    assert ack["type"] == "ack"

            # End room to trigger final flush
            end_res = client.post(
                f"/api/v2/rooms/{room_id}/end",
                headers={"Authorization": f"Bearer {trainer_token}"},
            )
            assert end_res.status_code == 200

        print(f"\n[BATCHING TEST] 1000 strokes committed in {commit_count} DB transaction(s)")
        assert commit_count >= 1
        assert commit_count < 10, f"Expected < 10 DB commits, observed {commit_count}"
    finally:
        event.remove(engine.sync_engine, "commit", _on_commit)


# ---------------- 6. STALE REVISION RETURNS CURRENT OBJECT ----------------

def test_stale_revision_returns_current_object():
    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)
    obj_id = f"img_{uuid.uuid4().hex[:8]}"

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
        ws.receive_json()
        ws.receive_json()

        ws.send_json({
            "v": 1,
            "type": "object_add",
            "ts": int(time.time() * 1000),
            "payload": {
                "obj": {
                    "id": obj_id, "kind": "image", "x": 10.0, "y": 20.0,
                    "w": 200.0, "h": 150.0, "z": 1, "rev": 1, "src": "https://example.com/a.png",
                }
            },
        })
        assert ws.receive_json()["type"] == "ack"

        # Valid update -> rev becomes 2, x becomes 99.0
        ws.send_json({
            "v": 1,
            "type": "object_update",
            "ts": int(time.time() * 1000),
            "payload": {"id": obj_id, "rev": 1, "patch": {"x": 99.0}},
        })
        assert ws.receive_json()["payload"]["rev"] == 2

        # Stale non-position update (rev=1) -> ERR_STALE_REVISION with current object
        ws.send_json({
            "v": 1,
            "type": "object_update",
            "ts": int(time.time() * 1000),
            "payload": {"id": obj_id, "rev": 1, "patch": {"src": "https://example.com/stale.png"}},
        })
        err = ws.receive_json()
        assert err["type"] == "error"
        assert err["payload"]["code"] == "ERR_STALE_REVISION"
        current_obj = err["payload"]["data"]["obj"]
        assert current_obj["id"] == obj_id
        assert current_obj["rev"] == 2
        assert current_obj["x"] == 99.0


# ---------------- 7. RATE LIMIT ----------------

def test_rate_limit_300_live_strokes_emits_at_most_once_per_sec_and_stays_alive():
    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
        ws.receive_json()
        ws.receive_json()

        for i in range(300):
            ws.send_json({
                "v": 1,
                "type": "stroke_points",
                "ts": int(time.time() * 1000),
                "payload": {"id": "live_1", "pts": [float(i), float(i)]},
            })

        # Should receive at most 1 ERR_RATE_LIMITED within the 1s burst
        err = ws.receive_json()
        assert err["type"] == "error"
        assert err["payload"]["code"] == "ERR_RATE_LIMITED"

        # Wait > 1s window reset and prove connection is still alive!
        time.sleep(1.05)
        ws.send_json({
            "v": 1,
            "type": "stroke_commit",
            "id": "after_rl",
            "ts": int(time.time() * 1000),
            "payload": {"id": f"s_alive_{uuid.uuid4().hex[:6]}", "pts": [0.0, 0.0, 10.0, 10.0], "color": "#000", "width": 2.0},
        })
        ack = ws.receive_json()
        assert ack["type"] == "ack"
        assert ack["id"] == "after_rl"


# ---------------- 8. ICE CREDENTIALS ----------------

def test_ice_servers_turn_rest_hmac_and_stun_fallback(monkeypatch: pytest.MonkeyPatch):
    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)

    # Requires token
    unauth = client.get("/api/v2/ice-servers")
    assert client.get("/api/ice-servers").status_code == 404
    assert unauth.status_code == 401

    # STUN-only fallback when TURN unset
    monkeypatch.setattr(settings, "TURN_URLS", "")
    monkeypatch.setattr(settings, "TURN_SECRET", "")
    stun_res = client.get(
        "/api/v2/ice-servers",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    assert stun_res.status_code == 200
    assert len(stun_res.json()["iceServers"]) == 1
    assert "username" not in stun_res.json()["iceServers"][0]

    # TURN REST scheme verification against independent HMAC-SHA1 reference
    test_secret = "super-secret-turn-key"
    monkeypatch.setattr(settings, "TURN_URLS", "turn:turn.example.com:3478,turns:turn.example.com:5349")
    monkeypatch.setattr(settings, "TURN_SECRET", test_secret)
    monkeypatch.setattr(settings, "TURN_TTL_SECONDS", 3600)

    before = int(time.time())
    turn_res = client.get(
        "/api/v2/ice-servers",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    after = int(time.time())
    assert turn_res.status_code == 200

    servers = turn_res.json()["iceServers"]
    assert len(servers) == 2
    turn_entry = servers[1]
    assert turn_entry["urls"] == ["turn:turn.example.com:3478", "turns:turn.example.com:5349"]

    username = turn_entry["username"]
    expiry_str, parsed_room = username.split(":", 1)
    assert parsed_room == room_id
    expiry = int(expiry_str)
    assert before + 3600 <= expiry <= after + 3600

    expected_cred = base64.b64encode(
        hmac.new(test_secret.encode("utf-8"), username.encode("utf-8"), hashlib.sha1).digest()
    ).decode("ascii")
    assert turn_entry["credential"] == expected_cred


# ---------------- 9. HEARTBEAT ----------------

def test_heartbeat_drops_socket_without_pong(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "WS_HEARTBEAT_INTERVAL", 0.05)
    monkeypatch.setattr(settings, "WS_HEARTBEAT_TIMEOUT", 0.05)

    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
        assert ws.receive_json()["type"] == "snapshot"
        assert ws.receive_json()["type"] == "peer"

        # Idle > 0.05s triggers ping ephemeral
        ping = ws.receive_json()
        assert ping["type"] == "ephemeral"
        assert ping["payload"]["topic"] == "ping"

        # No pong sent -> server closes socket with 4408
        with pytest.raises(WebSocketDisconnect) as exc_info:
            ws.receive_json()
        assert exc_info.value.code == 4408
