"""
Integration tests for Live Session Studio v2 REST API and WebSocket protocols.
Uses Starlette TestClient with websocket_connect.
"""
import uuid
import pytest
from starlette.testclient import TestClient
from main import app

client = TestClient(app)


def test_v2_rest_api_create_and_get_room():
    session_id = f"test_room_{uuid.uuid4().hex[:8]}"
    
    # 1. Create / init room
    res = client.post("/api/v2/rooms", json={"session_id": session_id, "trainer_id": "1", "learner_id": "2"})
    assert res.status_code == 201
    data = res.json()
    assert data["session_id"] == session_id
    assert data["status"] == "active"

    # 2. Get room info
    res2 = client.get(f"/api/v2/rooms/{session_id}")
    assert res2.status_code == 200
    info = res2.json()
    assert info["session_id"] == session_id
    assert "view" in info
    assert "tool_access" in info

    # 3. Get room snapshot
    res3 = client.get(f"/api/v2/rooms/{session_id}/snapshot")
    assert res3.status_code == 200
    snap = res3.json()
    assert "objects" in snap
    assert "strokes" in snap
    assert "view" in snap
    assert "toolAccess" in snap


def test_v2_auth_token_generation():
    session_id = f"test_token_{uuid.uuid4().hex[:8]}"
    res = client.post("/api/v2/auth/token", json={"session_id": session_id, "role": "trainer", "user_id": "user_42"})
    assert res.status_code == 200
    data = res.json()
    assert "access_token" in data
    assert data["role"] == "trainer"
    assert data["session_id"] == session_id


def test_v2_websocket_snapshot_and_peer_with_token():
    session_id = f"test_ws_token_{uuid.uuid4().hex[:8]}"
    
    # Generate token
    token_res = client.post("/api/v2/auth/token", json={"session_id": session_id, "role": "trainer", "user_id": "t1"})
    token = token_res.json()["access_token"]

    # Connect with token
    with client.websocket_connect(f"/ws/v2/{session_id}?token={token}") as ws:
        snapshot = ws.receive_json()
        assert snapshot["v"] == 1
        assert snapshot["type"] == "snapshot"
        assert "objects" in snapshot["payload"]
        assert "strokes" in snapshot["payload"]

        peer = ws.receive_json()
        assert peer["v"] == 1
        assert peer["type"] == "peer"
        assert peer["payload"]["state"] == "waiting"


def test_v2_websocket_two_participants_peer_state():
    session_id = f"test_duo_{uuid.uuid4().hex[:8]}"
    client_trainer = TestClient(app)
    client_learner = TestClient(app)

    with client_trainer.websocket_connect(f"/ws/v2/{session_id}?role=trainer&user_id=1") as trainer_ws:
        # Trainer gets initial snapshot and peer: waiting
        t_snap = trainer_ws.receive_json()
        assert t_snap["type"] == "snapshot"
        t_peer = trainer_ws.receive_json()
        assert t_peer["payload"]["state"] == "waiting"

        # Learner connects
        with client_learner.websocket_connect(f"/ws/v2/{session_id}?role=learner&user_id=2") as learner_ws:
            # Learner gets snapshot and peer: connected
            l_snap = learner_ws.receive_json()
            assert l_snap["type"] == "snapshot"
            l_peer = learner_ws.receive_json()
            assert l_peer["payload"]["state"] == "connected"

            # Trainer receives notification that learner connected
            t_update = trainer_ws.receive_json()
            assert t_update["type"] == "peer"
            assert t_update["payload"]["role"] == "learner"
            assert t_update["payload"]["state"] == "connected"


def test_v2_websocket_stroke_commit_and_ack():
    session_id = f"test_stroke_{uuid.uuid4().hex[:8]}"
    client_trainer = TestClient(app)
    client_learner = TestClient(app)

    with client_trainer.websocket_connect(f"/ws/v2/{session_id}?role=trainer&user_id=1") as trainer_ws:
        trainer_ws.receive_json()  # snapshot
        trainer_ws.receive_json()  # peer

        with client_learner.websocket_connect(f"/ws/v2/{session_id}?role=learner&user_id=2") as learner_ws:
            learner_ws.receive_json()  # snapshot
            learner_ws.receive_json()  # peer
            trainer_ws.receive_json()  # learner connected

            # Trainer commits stroke
            stroke_id = f"strk_{uuid.uuid4().hex[:8]}"
            trainer_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "id": "req_1",
                "ts": 1732958400000,
                "payload": {
                    "id": stroke_id,
                    "pts": [10.0, 20.0, 30.5, 40.5],
                    "color": "#ff0000",
                    "width": 3.0,
                }
            })

            # Trainer receives ack
            ack = trainer_ws.receive_json()
            assert ack["type"] == "ack"
            assert ack["payload"]["id"] == stroke_id
            assert ack["payload"]["rev"] >= 1

            # Learner receives relayed stroke_commit
            relayed = learner_ws.receive_json()
            assert relayed["type"] == "stroke_commit"
            assert relayed["payload"]["id"] == stroke_id
            assert relayed["payload"]["color"] == "#ff0000"


def test_v2_websocket_object_lifecycle_and_stale_rev():
    session_id = f"test_obj_{uuid.uuid4().hex[:8]}"

    with client.websocket_connect(f"/ws/v2/{session_id}?role=trainer&user_id=1") as ws:
        ws.receive_json()  # snapshot
        ws.receive_json()  # peer

        # 1. Object Add
        obj_id = f"image_{uuid.uuid4().hex[:8]}"
        ws.send_json({
            "v": 1,
            "type": "object_add",
            "id": "req_add",
            "ts": 1732958400000,
            "payload": {
                "obj": {
                    "id": obj_id,
                    "kind": "image",
                    "x": 100.0,
                    "y": 150.0,
                    "w": 300.0,
                    "h": 200.0,
                    "z": 1,
                    "rev": 1,
                    "src": "http://example.com/demo.png"
                }
            }
        })
        ack_add = ws.receive_json()
        assert ack_add["type"] == "ack"
        assert ack_add["payload"]["id"] == obj_id

        # 2. Object Update with valid rev
        ws.send_json({
            "v": 1,
            "type": "object_update",
            "id": "req_upd",
            "ts": 1732958400100,
            "payload": {
                "id": obj_id,
                "rev": 1,
                "patch": {"x": 120.0}
            }
        })
        ack_upd = ws.receive_json()
        assert ack_upd["type"] == "ack"
        assert ack_upd["payload"]["rev"] == 2

        # 3. Object Update with STALE rev (client sends rev 1 again, but server is at 2)
        ws.send_json({
            "v": 1,
            "type": "object_update",
            "id": "req_stale",
            "ts": 1732958400200,
            "payload": {
                "id": obj_id,
                "rev": 1,  # Stale!
                "patch": {"x": 200.0}
            }
        })
        err_msg = ws.receive_json()
        assert err_msg["type"] == "error"
        assert err_msg["payload"]["code"] == "ERR_STALE_REVISION"

        # 4. Object Delete
        ws.send_json({
            "v": 1,
            "type": "object_delete",
            "id": "req_del",
            "ts": 1732958400300,
            "payload": {"id": obj_id}
        })
        ack_del = ws.receive_json()
        assert ack_del["type"] == "ack"


def test_v2_websocket_permissions_and_ephemeral():
    session_id = f"test_perm_{uuid.uuid4().hex[:8]}"
    client_trainer = TestClient(app)
    client_learner = TestClient(app)

    with client_trainer.websocket_connect(f"/ws/v2/{session_id}?role=trainer&user_id=1") as trainer_ws:
        trainer_ws.receive_json()  # snapshot
        trainer_ws.receive_json()  # peer

        with client_learner.websocket_connect(f"/ws/v2/{session_id}?role=learner&user_id=2") as learner_ws:
            learner_ws.receive_json()  # snapshot
            learner_ws.receive_json()  # peer
            trainer_ws.receive_json()  # learner joined

            # 1. Learner attempts tool_access (Forbidden)
            learner_ws.send_json({
                "v": 1,
                "type": "tool_access",
                "ts": 1732958400000,
                "payload": {"select": True, "drag": True, "draw": True, "view": True}
            })
            err1 = learner_ws.receive_json()
            assert err1["type"] == "error"
            assert err1["payload"]["code"] == "ERR_FORBIDDEN"

            # 2. Trainer disables drawing
            trainer_ws.send_json({
                "v": 1,
                "type": "tool_access",
                "ts": 1732958400100,
                "payload": {"select": True, "drag": True, "draw": False, "view": True}
            })
            trainer_ws.receive_json()  # ack to trainer
            learner_access = learner_ws.receive_json()  # relay to learner
            assert learner_access["type"] == "tool_access"
            assert learner_access["payload"]["draw"] is False

            # 3. Learner attempts drawing while draw is disabled (Forbidden)
            learner_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "ts": 1732958400200,
                "payload": {"id": "strk_fail", "pts": [0.0, 0.0], "color": "#000", "width": 1.0}
            })
            err2 = learner_ws.receive_json()
            assert err2["type"] == "error"
            assert err2["payload"]["code"] == "ERR_FORBIDDEN"

            # 4. Ephemeral topic view_info allowed
            trainer_ws.send_json({
                "v": 1,
                "type": "ephemeral",
                "ts": 1732958400300,
                "payload": {
                    "topic": "view_info",
                    "data": {"cx": 100.0, "cy": 150.0, "w": 1920.0, "h": 1080.0}
                }
            })
            eph_relayed = learner_ws.receive_json()
            assert eph_relayed["type"] == "ephemeral"
            assert eph_relayed["payload"]["topic"] == "view_info"
            assert eph_relayed["payload"]["data"]["cx"] == 100.0


def test_v2_legacy_websocket_disabled_by_default():
    # Legacy websocket endpoint /ws/whiteboard should not be registered when ENABLE_LEGACY_WS is False
    with pytest.raises(Exception):
        with client.websocket_connect("/ws/whiteboard/session_old"):
            pass
