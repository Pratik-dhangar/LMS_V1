"""
Tests for v2 ephemeral topic allowlist, RTC size limits, calc_op gating,
waiting-learner pong-only rule, and snapshot ephemeral state restoration.
"""
import time

from starlette.testclient import TestClient

from app.v2.state import (
    LEARNER_EPHEMERAL_TOPICS,
    RTC_MAX_PAYLOAD_BYTES,
    TRAINER_EPHEMERAL_TOPICS,
)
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


def _env(topic: str, data: dict, msg_id: str | None = None) -> dict:
    msg: dict = {
        "v": 1,
        "type": "ephemeral",
        "ts": int(time.time() * 1000),
        "payload": {"topic": topic, "data": data},
    }
    if msg_id is not None:
        msg["id"] = msg_id
    return msg


def _join_and_admit(client: TestClient, room_id: str, trainer_token: str, join_code: str) -> str:
    j_res = client.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": join_code, "displayName": "Learner"},
    )
    assert j_res.status_code == 200
    learner_token = j_res.json()["learnerToken"]

    a_res = client.post(
        f"/api/v2/rooms/{room_id}/admit",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    assert a_res.status_code == 200
    return learner_token


def _drain_until_type(ws, target_type: str, max_reads: int = 10) -> dict:
    for _ in range(max_reads):
        msg = ws.receive_json()
        if msg["type"] == target_type:
            return msg
    raise AssertionError(f"Did not receive message of type {target_type}")


def test_every_allowed_topic_relays_to_peer():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)

    trainer_samples: dict[str, dict] = {
        "cursor": {"state": "laser", "x": 12, "y": 34},
        "signal_ack": {"kind": "help"},
        "bring_view": {"cx": 0, "cy": 0, "w": 1000, "h": 600},
        "prompt": {"text": "Solve for x"},
        "qa_open": {"question": "What is 2+2?", "id": "q1"},
        "qa_close": {"id": "q1"},
        "freeze": {"frozen": True},
        "wait": {"on": True},
        "stopwatch": {"isRunning": True, "elapsedMs": 1200, "startedAt": 1732958400000},
        "music": {"action": "play", "track": "lofi", "volume": 0.5},
        "calculator": {"isOpen": True, "display": "0", "allowed": True},
        "sticker": {"type": "stars", "count": 5},
        "sticker_pop": {"id": "st2"},
        "reaction": {"type": "clap"},
        "prompt_meter": {"value": 80},
        "reinforcement": {"value": 90, "visible": True},
        "media_state": {"id": "vid1", "playing": True, "currentTime": 12.5},
        "media_state_peer": {"mic": True, "camera": False},
        "view_info": {"cx": 0, "cy": 0, "w": 1440, "h": 900},
        "rtc_offer": {"sdp": "v=0...offer"},
        "rtc_answer": {"sdp": "v=0...answer"},
        "rtc_ice": {"candidate": "cand1"},
        "rtc_hangup": {},
        "ping": {},
    }
    assert set(trainer_samples.keys()) | {"pong"} == TRAINER_EPHEMERAL_TOPICS

    learner_samples: dict[str, dict] = {
        "cursor": {"state": "move", "x": 20, "y": 50},
        "signal": {"kind": "help"},
        "learner_signal": {"signal": "help"},
        "qa_answer": {"id": "q1", "text": "4"},
        "qa_submit": {"id": "q1"},
        "sticker_pop": {"id": "st1"},
        "calc_op": {"key": "7", "display": "7"},
        "media_state_peer": {"mic": False, "camera": True},
        "view_info": {"cx": 10, "cy": 20, "w": 844, "h": 390},
        "rtc_offer": {"sdp": "v=0...l_offer"},
        "rtc_answer": {"sdp": "v=0...l_answer"},
        "rtc_ice": {"candidate": "l_cand1"},
        "rtc_hangup": {},
        "ping": {},
    }
    assert set(learner_samples.keys()) | {"pong"} == LEARNER_EPHEMERAL_TOPICS

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        assert t_ws.receive_json()["type"] == "snapshot"
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            _drain_until_type(l_ws, "snapshot")
            _drain_until_type(t_ws, "peer")

            # Trainer -> Learner for every allowed trainer topic (calculator sets allowed=True)
            for topic, data in trainer_samples.items():
                t_ws.send_json(_env(topic, data))
                relayed = _drain_until_type(l_ws, "ephemeral")
                assert relayed["from"] == "trainer"
                assert relayed["payload"]["topic"] == topic
                expected = {**data, "displayName": "Trainer"} if topic in {"cursor", "bring_view", "signal_ack"} else data
                assert relayed["payload"]["data"] == expected

            # Learner -> Trainer for every allowed learner topic
            for topic, data in learner_samples.items():
                l_ws.send_json(_env(topic, data))
                relayed = _drain_until_type(t_ws, "ephemeral")
                assert relayed["from"] == "learner"
                assert relayed["payload"]["topic"] == topic
                expected = {**data, "displayName": "Learner"} if topic in {"cursor", "learner_signal", "signal"} else data
                assert relayed["payload"]["data"] == expected


def test_disallowed_and_unknown_topics_return_err_forbidden():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)

    trainer_disallowed = sorted((LEARNER_EPHEMERAL_TOPICS - TRAINER_EPHEMERAL_TOPICS) | {"unknown_topic"})
    learner_disallowed = sorted((TRAINER_EPHEMERAL_TOPICS - LEARNER_EPHEMERAL_TOPICS) | {"unknown_topic"})

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        assert t_ws.receive_json()["type"] == "snapshot"
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            _drain_until_type(l_ws, "snapshot")

            for i, topic in enumerate(trainer_disallowed):
                t_ws.send_json(_env(topic, {}, msg_id=f"t_bad_{i}"))
                err = _drain_until_type(t_ws, "error")
                assert err["payload"]["code"] == "ERR_FORBIDDEN"

            for i, topic in enumerate(learner_disallowed):
                l_ws.send_json(_env(topic, {}, msg_id=f"l_bad_{i}"))
                err = _drain_until_type(l_ws, "error")
                assert err["payload"]["code"] == "ERR_FORBIDDEN"


def test_waiting_learner_may_only_send_pong():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)

    j_res = client.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": join_code, "displayName": "WaitingLearner"},
    )
    assert j_res.status_code == 200
    learner_token = j_res.json()["learnerToken"]

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        assert t_ws.receive_json()["type"] == "snapshot"
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            peer_msg = l_ws.receive_json()
            assert peer_msg["type"] == "peer"
            assert peer_msg["payload"]["state"] == "waiting"

            # pong is accepted silently
            l_ws.send_json(_env("pong", {}))

            # rtc_offer while waiting is rejected with ERR_NOT_ADMITTED
            l_ws.send_json(_env("rtc_offer", {"sdp": "v=0..."}, msg_id="wait_rtc"))
            err = _drain_until_type(l_ws, "error")
            assert err["payload"]["code"] == "ERR_NOT_ADMITTED"


def test_rtc_oversize_rejected():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)

    oversized_sdp = "x" * (RTC_MAX_PAYLOAD_BYTES + 100)

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        assert t_ws.receive_json()["type"] == "snapshot"
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            _drain_until_type(l_ws, "snapshot")

            t_ws.send_json(_env("rtc_offer", {"sdp": oversized_sdp}, msg_id="big_rtc"))
            err = _drain_until_type(t_ws, "error")
            assert err["payload"]["code"] == "ERR_INVALID_MESSAGE"

            l_ws.send_json(_env("rtc_ice", {"candidate": oversized_sdp}, msg_id="big_ice"))
            err2 = _drain_until_type(l_ws, "error")
            assert err2["payload"]["code"] == "ERR_INVALID_MESSAGE"


def test_calc_op_rejected_unless_calculator_allowed_true():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        assert t_ws.receive_json()["type"] == "snapshot"
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            _drain_until_type(l_ws, "snapshot")

            # 1. Default (no calculator state yet) -> ERR_FORBIDDEN
            l_ws.send_json(_env("calc_op", {"key": "1", "display": "1"}, msg_id="c1"))
            err1 = _drain_until_type(l_ws, "error")
            assert err1["payload"]["code"] == "ERR_FORBIDDEN"

            # 2. Trainer sets calculator allowed=False -> ERR_FORBIDDEN
            t_ws.send_json(_env("calculator", {"isOpen": True, "display": "0", "allowed": False}))
            _drain_until_type(l_ws, "ephemeral")
            l_ws.send_json(_env("calc_op", {"key": "2", "display": "2"}, msg_id="c2"))
            err2 = _drain_until_type(l_ws, "error")
            assert err2["payload"]["code"] == "ERR_FORBIDDEN"

            # 3. Trainer sets calculator allowed=True -> calc_op relays to trainer
            t_ws.send_json(_env("calculator", {"isOpen": True, "display": "0", "allowed": True}))
            _drain_until_type(l_ws, "ephemeral")
            l_ws.send_json(_env("calc_op", {"key": "3", "display": "3"}, msg_id="c3"))
            relayed = _drain_until_type(t_ws, "ephemeral")
            assert relayed["payload"]["topic"] == "calc_op"
            assert relayed["payload"]["data"] == {"key": "3", "display": "3"}


def test_snapshot_restores_ephemeral_state_on_reconnect():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)

    freeze_data = {"frozen": True}
    wait_data = {"on": True}
    stopwatch_data = {"isRunning": True, "elapsedMs": 5000, "startedAt": 1732958400000}
    calc_data = {"isOpen": True, "display": "42", "allowed": True}
    music_data = {"action": "play", "track": "ambient", "volume": 0.7}
    qa_open_data = {"question": "Capital of France?", "id": "q_1"}
    first_media = {"id": "clip-a", "playing": True, "currentTime": 10}
    second_media = {"id": "clip-b", "playing": False, "currentTime": 2}

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        assert t_ws.receive_json()["type"] == "snapshot"

        t_ws.send_json(_env("freeze", freeze_data))
        t_ws.send_json(_env("wait", wait_data))
        t_ws.send_json(_env("stopwatch", stopwatch_data))
        t_ws.send_json(_env("calculator", calc_data))
        t_ws.send_json(_env("music", music_data))
        t_ws.send_json(_env("qa_open", qa_open_data))
        t_ws.send_json(_env("media_state", first_media))
        t_ws.send_json(_env("media_state", second_media))
        # Non-cached ephemeral topic should not appear in snapshot
        t_ws.send_json(_env("prompt", {"text": "Look here"}))

        # Learner connects and receives snapshot containing all cached ephemeral states
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            snap = _drain_until_type(l_ws, "snapshot")
            eph = snap["payload"]["ephemeral"]
            assert eph["freeze"] == freeze_data
            assert eph["wait"] == wait_data
            assert eph["stopwatch"] == stopwatch_data
            assert eph["calculator"] == calc_data
            assert eph["music"] == music_data
            assert eph["qa_open"] == qa_open_data
            assert eph["media_state:clip-a"] == first_media
            assert eph["media_state:clip-b"] == second_media
            assert "prompt" not in eph

        # Close Q&A -> qa_open is cleared from snapshot on next reconnect
        t_ws.send_json(_env("qa_close", {"id": "q_1"}))
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws2:
            snap2 = _drain_until_type(l_ws2, "snapshot")
            eph2 = snap2["payload"]["ephemeral"]
            assert eph2["freeze"] == freeze_data
            assert eph2["calculator"] == calc_data
            assert eph2["media_state:clip-a"] == first_media
            assert eph2["media_state:clip-b"] == second_media
            assert "qa_open" not in eph2
