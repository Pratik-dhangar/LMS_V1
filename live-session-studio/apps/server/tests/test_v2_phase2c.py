"""
Phase 2c Hardening Tests:
- Join-code takeover prevention, sub-matching (4403 vs 4409), rejoin, 24h expiry, /join rate limit (429)
- Production secrets validation (JWT_SECRET, TURN_SECRET) & SECRET_KEY deprecation warning
- Single-use WS tickets, ?token= gate, and log redaction filter
- Bounded per-connection writer queue (5000 live burst + peer disconnect isolation)
- Flush retry with exponential backoff, idle eviction + reload, shutdown flush
- /readyz database probe & structured v2 logs
- Same-sender dragging revision rules (50 rapid updates without waiting for acks)
"""
import asyncio
import logging
import time
import uuid

import pytest
from jose import jwt
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from uvicorn.logging import AccessFormatter

from app.core.config import Settings, settings, validate_and_init_secrets
from app.v2 import auth as auth_mod
from app.v2 import persistence as persistence_mod
from app.v2 import state as state_mod
from app.v2.logging_utils import RedactSecretsFilter
from app.v2.state import manager
from main import app


def _create_room(client: TestClient) -> tuple[str, str, str]:
    res = client.post("/api/v2/rooms")
    assert res.status_code == 201
    d = res.json()
    return d["roomId"], d["trainerToken"], d["learnerJoinCode"]


def _ws_url(client: TestClient, room_id: str, token: str) -> str:
    res = client.post(
        f"/api/v2/rooms/{room_id}/ws-ticket",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    return f"/ws/v2/{room_id}?ticket={res.json()['ticket']}"


# ---------------- STEP 1: JOIN-CODE TAKEOVER ----------------

def test_join_code_format_and_24h_expiry():
    client = TestClient(app)
    room_id, _, join_code = _create_room(client)
    assert len(join_code) >= 8
    assert all(ch in auth_mod.JOIN_CODE_ALPHABET for ch in join_code)

    # Simulate 25h old room -> join returns 410 Gone
    room_state = asyncio.run(manager.get_or_load_room(room_id))
    assert room_state is not None
    room_state.created_at_ts = time.time() - (25 * 3600)

    res = client.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": join_code, "displayName": "Late"},
    )
    assert res.status_code == 410


def test_join_returns_409_after_admit_and_rejoin_preserves_sub():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)

    j_res = client.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": join_code, "displayName": "Alice"},
    )
    assert j_res.status_code == 200
    learner_token_1 = j_res.json()["learnerToken"]
    claims_1 = jwt.decode(learner_token_1, settings.JWT_SECRET, algorithms=["HS256"])

    # Admit learner
    admit = client.post(
        f"/api/v2/rooms/{room_id}/admit",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    assert admit.status_code == 200

    # Subsequent /join with code returns 409 Conflict
    j2 = client.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": join_code, "displayName": "Attacker"},
    )
    assert j2.status_code == 409

    # /rejoin with existing learnerToken returns fresh token with SAME sub
    rj = client.post(
        f"/api/v2/rooms/{room_id}/rejoin",
        headers={"Authorization": f"Bearer {learner_token_1}"},
    )
    assert rj.status_code == 200
    learner_token_2 = rj.json()["learnerToken"]
    claims_2 = jwt.decode(learner_token_2, settings.JWT_SECRET, algorithms=["HS256"])
    assert claims_2["sub"] == claims_1["sub"]
    assert rj.json()["state"] == "admitted"


def test_ws_different_sub_refused_4403_same_sub_replaces_4409():
    c1 = TestClient(app)
    c2 = TestClient(app)
    c3 = TestClient(app)
    room_id, trainer_token, join_code = _create_room(c1)

    j_res = c1.post(f"/api/v2/rooms/{room_id}/join", json={"joinCode": join_code, "displayName": "Alice"})
    learner_token = j_res.json()["learnerToken"]
    c1.post(f"/api/v2/rooms/{room_id}/admit", headers={"Authorization": f"Bearer {trainer_token}"})

    # Different sub token for same learner role
    other_sub_token = auth_mod.create_room_token(room_id=room_id, role="learner", sub=str(uuid.uuid4()))

    with c1.websocket_connect(_ws_url(c1, room_id, learner_token)) as ws1:
        assert ws1.receive_json()["type"] == "snapshot"
        assert ws1.receive_json()["type"] == "peer"

        # Different sub trying to occupy learner slot -> refused with 4403
        with (
            pytest.raises(WebSocketDisconnect) as exc_4403,
            c2.websocket_connect(_ws_url(c2, room_id, other_sub_token)) as ws_bad,
        ):
            ws_bad.receive_json()
        assert exc_4403.value.code == 4403

        # Same sub reconnecting -> replaces ws1 (closes ws1 with 4409)
        with c3.websocket_connect(_ws_url(c3, room_id, learner_token)) as ws3:
            assert ws3.receive_json()["type"] == "snapshot"
            with pytest.raises(WebSocketDisconnect) as exc_4409:
                ws1.receive_json()
            assert exc_4409.value.code == 4409


def test_join_rate_limit_429():
    auth_mod.clear_join_rate_limits()
    client = TestClient(app)
    room_id, _, _ = _create_room(client)

    for _ in range(5):
        r = client.post(
            f"/api/v2/rooms/{room_id}/join",
            json={"joinCode": "WRONGCODE", "displayName": "Spammer"},
        )
        assert r.status_code == 403

    r6 = client.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": "WRONGCODE", "displayName": "Spammer"},
    )
    assert r6.status_code == 429


# ---------------- STEP 2: SECRETS ----------------

def test_production_secrets_refusal_and_dev_mode(caplog: pytest.LogCaptureFixture):
    # Dev mode starts with empty secrets and auto-generates
    dev_cfg = Settings(APP_ENV="development", JWT_SECRET="", SECRET_KEY="")
    validate_and_init_secrets(dev_cfg)
    assert len(dev_cfg.JWT_SECRET) >= 32

    # SECRET_KEY deprecated alias logs warning
    with caplog.at_level(logging.WARNING):
        alias_cfg = Settings(APP_ENV="development", JWT_SECRET="", SECRET_KEY="a" * 32)
        validate_and_init_secrets(alias_cfg)
        assert alias_cfg.JWT_SECRET == "a" * 32
        assert any("SECRET_KEY is deprecated" in r.message for r in caplog.records)

    # Production missing JWT_SECRET -> refused
    with pytest.raises(ValueError, match="JWT_SECRET"):
        validate_and_init_secrets(Settings(APP_ENV="production", JWT_SECRET="", SECRET_KEY=""))

    # Production weak default JWT_SECRET -> refused
    with pytest.raises(ValueError, match="JWT_SECRET"):
        validate_and_init_secrets(Settings(APP_ENV="production", JWT_SECRET="changeme"))

    # Production short JWT_SECRET -> refused
    with pytest.raises(ValueError, match="JWT_SECRET"):
        validate_and_init_secrets(Settings(APP_ENV="production", JWT_SECRET="short_secret_123"))

    # Production with TURN_URLS set and missing/short TURN_SECRET -> refused
    with pytest.raises(ValueError, match="TURN_SECRET"):
        validate_and_init_secrets(
            Settings(
                APP_ENV="production",
                JWT_SECRET="x" * 32,
                TURN_URLS="turn:turn.example.com:3478",
                TURN_SECRET="too_short",
            )
        )

    # Production with strong JWT_SECRET and TURN_SECRET -> succeeds
    ok_cfg = Settings(
        APP_ENV="production",
        JWT_SECRET="x" * 32,
        TURN_URLS="turn:turn.example.com:3478",
        TURN_SECRET="y" * 32,
    )
    validate_and_init_secrets(ok_cfg)


# ---------------- STEP 3: WEBSOCKET TICKETS & REDACTION ----------------

def test_ws_ticket_single_use_expiry_wrong_room_and_dev_token_gate():
    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)
    other_room_id, _, _ = _create_room(client)

    # ?token= rejected when ENABLE_DEV_AUTH=false
    with (
        pytest.raises(WebSocketDisconnect) as exc_tok,
        client.websocket_connect(f"/ws/v2/{room_id}?token={trainer_token}") as ws,
    ):
        ws.receive_json()
    assert exc_tok.value.code == 4401

    # Issue ticket
    t_res = client.post(
        f"/api/v2/rooms/{room_id}/ws-ticket",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    assert t_res.status_code == 200
    ticket = t_res.json()["ticket"]

    # Wrong room rejects ticket (4401) and consumes it
    with (
        pytest.raises(WebSocketDisconnect) as exc_wrong,
        client.websocket_connect(f"/ws/v2/{other_room_id}?ticket={ticket}") as ws,
    ):
        ws.receive_json()
    assert exc_wrong.value.code == 4401

    # Fresh ticket works once
    t_res2 = client.post(
        f"/api/v2/rooms/{room_id}/ws-ticket",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    ticket2 = t_res2.json()["ticket"]
    with client.websocket_connect(f"/ws/v2/{room_id}?ticket={ticket2}") as ws:
        assert ws.receive_json()["type"] == "snapshot"

    # Reusing ticket2 fails with 4401
    with (
        pytest.raises(WebSocketDisconnect) as exc_reuse,
        client.websocket_connect(f"/ws/v2/{room_id}?ticket={ticket2}") as ws,
    ):
        ws.receive_json()
    assert exc_reuse.value.code == 4401

    # Expired ticket fails with 4401
    expired_ticket = auth_mod.create_ws_ticket(room_id=room_id, role="trainer", sub="t1", ttl_seconds=-1.0)
    with (
        pytest.raises(WebSocketDisconnect) as exc_exp,
        client.websocket_connect(f"/ws/v2/{room_id}?ticket={expired_ticket}") as ws,
    ):
        ws.receive_json()
    assert exc_exp.value.code == 4401


def test_log_redaction_strips_token_and_ticket(caplog: pytest.LogCaptureFixture):
    test_logger = logging.getLogger("test.redaction")
    flt = RedactSecretsFilter()
    test_logger.addFilter(flt)
    secret_tok = "eyJhbGciOiJIUzI1NiJ9.supersecret.sig"
    secret_tkt = "ticket_abcdef123456"

    with caplog.at_level(logging.INFO, logger="test.redaction"):
        test_logger.info("GET /ws/v2/r1?token=%s&ticket=%s", secret_tok, secret_tkt)
        test_logger.info(f"Direct ?ticket={secret_tkt} and ?token={secret_tok}")

    full_output = "\n".join(r.getMessage() for r in caplog.records)
    assert secret_tok not in full_output
    assert secret_tkt not in full_output
    assert "token=[REDACTED]" in full_output
    assert "ticket=[REDACTED]" in full_output


def test_uvicorn_access_log_keeps_format_and_redacts_ticket() -> None:
    record = logging.LogRecord(
        "uvicorn.access", logging.INFO, __file__, 0, '%s - "%s %s HTTP/%s" %d',
        ("127.0.0.1", "GET", "/ws/v2/r1?ticket=sample", "1.1", 200), None,
    )
    assert RedactSecretsFilter().filter(record)
    rendered = AccessFormatter('%(client_addr)s %(request_line)s %(status_code)s').format(record)
    assert rendered == "127.0.0.1 GET /ws/v2/r1?ticket=[REDACTED] HTTP/1.1 200 OK"


# ---------------- STEP 4: SAFE SENDING ----------------

def test_burst_5000_live_messages_and_peer_disconnect_isolation(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(state_mod, "RATE_LIMIT_MAX_MESSAGES", 10000)
    c_t = TestClient(app)
    c_l = TestClient(app)
    room_id, trainer_token, join_code = _create_room(c_t)
    l_token = c_l.post(f"/api/v2/rooms/{room_id}/join", json={"joinCode": join_code, "displayName": "Slow"}).json()["learnerToken"]
    c_t.post(f"/api/v2/rooms/{room_id}/admit", headers={"Authorization": f"Bearer {trainer_token}"})

    with c_t.websocket_connect(_ws_url(c_t, room_id, trainer_token)) as t_ws:
        t_ws.receive_json()
        t_ws.receive_json()

        with c_l.websocket_connect(_ws_url(c_l, room_id, l_token)) as l_ws:
            l_ws.receive_json()
            l_ws.receive_json()
            t_ws.receive_json()

            # Burst 5000 live-only messages without learner reading them
            for i in range(5000):
                t_ws.send_json({
                    "v": 1,
                    "type": "stroke_points",
                    "ts": 1732958400000 + i,
                    "payload": {"id": "live_burst", "pts": [float(i), float(i)]},
                })

            # Stored stroke_commit still succeeds for trainer
            s_id = f"stored_{uuid.uuid4().hex[:6]}"
            t_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "id": "stored_1",
                "ts": int(time.time() * 1000),
                "payload": {"id": s_id, "pts": [0.0, 0.0, 10.0, 10.0], "color": "#000", "width": 2.0},
            })
            ack = t_ws.receive_json()
            assert ack["type"] == "ack"
            assert ack["id"] == "stored_1"

        # Learner socket closed; trainer remains healthy and receives disconnect peer notice
        peer_disc = t_ws.receive_json()
        assert peer_disc["type"] == "peer"
        assert peer_disc["payload"]["state"] == "disconnected"

        t_ws.send_json({
            "v": 1,
            "type": "stroke_commit",
            "id": "after_peer_close",
            "ts": int(time.time() * 1000),
            "payload": {"id": f"s_{uuid.uuid4().hex[:6]}", "pts": [1.0, 1.0, 5.0, 5.0], "color": "#000", "width": 2.0},
        })
        assert t_ws.receive_json()["id"] == "after_peer_close"


# ---------------- STEP 5: EVICTION, RETRY, SHUTDOWN FLUSH ----------------

def test_flush_failure_backoff_retry_no_data_loss(monkeypatch: pytest.MonkeyPatch):
    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)

    s_id = f"retry_{uuid.uuid4().hex[:6]}"
    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
        ws.receive_json()
        ws.receive_json()
        ws.send_json({
            "v": 1,
            "type": "stroke_commit",
            "ts": int(time.time() * 1000),
            "payload": {"id": s_id, "pts": [0.0, 0.0, 30.0, 30.0], "color": "#f00", "width": 2.0},
        })
        assert ws.receive_json()["type"] == "ack"

    real_flush = persistence_mod.flush_room_changes
    attempts = 0

    async def failing_once(rid: str, changes):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise RuntimeError("Simulated DB blip")
        await real_flush(rid, changes)

    monkeypatch.setattr(persistence_mod, "flush_room_changes", failing_once)

    # First flush fails -> backoff set to 1.0s and pending preserved
    ok1 = asyncio.run(manager.flush_room(room_id, force=True))
    assert ok1 is False
    room_state = asyncio.run(manager.get_or_load_room(room_id))
    assert room_state is not None
    assert room_state.retry_backoff == 1.0
    assert room_state.has_pending() is True

    # Second flush succeeds -> backoff reset and stroke persisted in DB
    ok2 = asyncio.run(manager.flush_room(room_id, force=True))
    assert ok2 is True
    assert room_state.retry_backoff == 0.0
    assert room_state.has_pending() is False

    # Clear cache & reload from DB to prove no data lost
    manager.clear_room_cache(room_id)
    reloaded = asyncio.run(manager.get_or_load_room(room_id))
    assert reloaded is not None
    assert s_id in reloaded.strokes


def test_idle_eviction_and_reload_from_db(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "ROOM_IDLE_EVICT_SECONDS", 0.01)
    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)

    s_id = f"evict_{uuid.uuid4().hex[:6]}"
    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
        ws.receive_json()
        ws.receive_json()
        ws.send_json({
            "v": 1,
            "type": "stroke_commit",
            "ts": int(time.time() * 1000),
            "payload": {"id": s_id, "pts": [0.0, 0.0, 15.0, 15.0], "color": "#000", "width": 2.0},
        })
        assert ws.receive_json()["type"] == "ack"

    time.sleep(0.02)
    asyncio.run(manager.flush_all(force=True))
    assert room_id not in manager._room_states

    # Reloads cleanly from DB on next REST/WS touch
    snap = client.get(f"/api/v2/rooms/{room_id}/snapshot", headers={"Authorization": f"Bearer {trainer_token}"})
    assert snap.status_code == 200
    assert any(s["id"] == s_id for s in snap.json()["strokes"])


def test_shutdown_flush_persists_pending():
    s_id = f"shut_{uuid.uuid4().hex[:6]}"
    with TestClient(app) as client:
        room_id, trainer_token, _ = _create_room(client)
        with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
            ws.receive_json()
            ws.receive_json()
            ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "ts": int(time.time() * 1000),
                "payload": {"id": s_id, "pts": [2.0, 2.0, 8.0, 8.0], "color": "#000", "width": 2.0},
            })
            assert ws.receive_json()["type"] == "ack"
    # Lifespan exit flushed pending writes; clear cache & reload to verify
    manager.clear_room_cache(room_id)
    reloaded = asyncio.run(manager.get_or_load_room(room_id))
    assert reloaded is not None
    assert s_id in reloaded.strokes


# ---------------- STEP 6: OBSERVABILITY & READYZ ----------------

def test_readyz_and_structured_v2_logs(caplog: pytest.LogCaptureFixture):
    client = TestClient(app)
    with caplog.at_level(logging.INFO):
        res = client.get("/readyz")
        assert res.status_code == 200
        assert res.json() == {"status": "ready", "database": "ok"}

        room_id, trainer_token, _ = _create_room(client)
        with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
            ws.receive_json()

    v2_lines = [r.getMessage() for r in caplog.records if f"roomId={room_id}" in r.getMessage()]
    assert len(v2_lines) >= 1
    assert any("role=trainer" in line for line in v2_lines)
    assert all(trainer_token not in line for line in v2_lines)


# ---------------- STEP 7: DRAG REVISION RULES ----------------

def test_50_rapid_same_sender_position_updates_succeed():
    client = TestClient(app)
    room_id, trainer_token, _ = _create_room(client)
    obj_id = f"drag_{uuid.uuid4().hex[:6]}"

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as ws:
        ws.receive_json()
        ws.receive_json()

        ws.send_json({
            "v": 1,
            "type": "object_add",
            "ts": int(time.time() * 1000),
            "payload": {
                "obj": {"id": obj_id, "kind": "image", "x": 0.0, "y": 0.0, "w": 100.0, "h": 100.0, "z": 1, "rev": 1, "src": "https://example.com/a.png"}
            },
        })
        assert ws.receive_json()["type"] == "ack"

        # Send 50 rapid position updates all with base rev=1 without waiting for acks
        for i in range(50):
            ws.send_json({
                "v": 1,
                "type": "object_update",
                "id": f"drag_{i}",
                "ts": int(time.time() * 1000) + i,
                "payload": {"id": obj_id, "rev": 1, "patch": {"x": float(i), "y": float(i * 2)}},
            })

        acks = [ws.receive_json() for _ in range(50)]
        assert all(a["type"] == "ack" for a in acks)
        assert [a["payload"]["rev"] for a in acks] == list(range(2, 52))


def test_other_participant_update_causes_stale_rev_and_stale_non_position_rejected():
    c_t = TestClient(app)
    c_l = TestClient(app)
    room_id, trainer_token, join_code = _create_room(c_t)
    l_token = c_l.post(f"/api/v2/rooms/{room_id}/join", json={"joinCode": join_code, "displayName": "DragPeer"}).json()["learnerToken"]
    c_t.post(f"/api/v2/rooms/{room_id}/admit", headers={"Authorization": f"Bearer {trainer_token}"})

    obj_id = f"drag_peer_{uuid.uuid4().hex[:6]}"
    with c_t.websocket_connect(_ws_url(c_t, room_id, trainer_token)) as t_ws:
        t_ws.receive_json()
        t_ws.receive_json()
        with c_l.websocket_connect(_ws_url(c_l, room_id, l_token)) as l_ws:
            l_ws.receive_json()
            l_ws.receive_json()
            t_ws.receive_json()

            t_ws.send_json({
                "v": 1,
                "type": "object_add",
                "ts": int(time.time() * 1000),
                "payload": {
                    "obj": {"id": obj_id, "kind": "image", "x": 0.0, "y": 0.0, "w": 100.0, "h": 100.0, "z": 1, "rev": 1, "src": "https://example.com/a.png"}
                },
            })
            assert t_ws.receive_json()["type"] == "ack"
            assert l_ws.receive_json()["type"] == "object_add"

            # Learner moves object -> rev becomes 2, last_writer becomes learner
            l_ws.send_json({
                "v": 1,
                "type": "object_update",
                "ts": int(time.time() * 1000),
                "payload": {"id": obj_id, "rev": 1, "patch": {"x": 42.0}},
            })
            assert l_ws.receive_json()["payload"]["rev"] == 2
            assert t_ws.receive_json()["type"] == "object_update"

            # Trainer sends position update with stale rev=1 -> ERR_STALE_REVISION (last_writer was learner)
            t_ws.send_json({
                "v": 1,
                "type": "object_update",
                "ts": int(time.time() * 1000),
                "payload": {"id": obj_id, "rev": 1, "patch": {"x": 99.0}},
            })
            err = t_ws.receive_json()
            assert err["type"] == "error"
            assert err["payload"]["code"] == "ERR_STALE_REVISION"
            assert err["payload"]["data"]["obj"]["rev"] == 2

            # Trainer sends non-position patch with stale rev=1 -> always rejected
            t_ws.send_json({
                "v": 1,
                "type": "object_update",
                "ts": int(time.time() * 1000),
                "payload": {"id": obj_id, "rev": 1, "patch": {"src": "https://example.com/b.png"}},
            })
            err2 = t_ws.receive_json()
            assert err2["type"] == "error"
            assert err2["payload"]["code"] == "ERR_STALE_REVISION"
