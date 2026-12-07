import asyncio
import time

from starlette.testclient import TestClient
from test_v2_clear_and_restore import (
    _create_room,
    _drain_until_type,
    _join_and_admit,
    _ws_url,
)

from app.v2.persistence import load_room_from_db
from app.v2.state import manager
from main import app


def test_cursor_limit_silently_drops_after_40_and_laser_checks_draw():
    client = TestClient(app)
    room_id, token, code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, token, code)
    with client.websocket_connect(_ws_url(client, room_id, token)) as host:
        _drain_until_type(host, "snapshot")
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as learner:
            _drain_until_type(learner, "snapshot")
            _drain_until_type(host, "peer")
            start = time.monotonic()
            for index in range(45):
                host.send_json({"v": 1, "type": "ephemeral", "ts": 0, "payload": {
                    "topic": "cursor", "data": {"x": index, "y": 4, "state": "move", "displayName": "Spoof"},
                }})
            host.send_json({"v": 1, "type": "ephemeral", "ts": 0, "payload": {"topic": "prompt", "data": {"text": "barrier"}}})
            received = []
            while True:
                message = _drain_until_type(learner, "ephemeral")
                if message["payload"]["topic"] == "prompt":
                    break
                received.append(message)
            assert time.monotonic() - start < 1
            assert len(received) == 40
            assert all(message["payload"]["data"]["displayName"] == "Trainer" for message in received)
            host.send_json({"v": 1, "type": "tool_access", "ts": 0, "payload": {
                "select": True, "drag": True, "draw": False, "view": True,
            }})
            _drain_until_type(host, "ack")
            _drain_until_type(learner, "tool_access")
            learner.send_json({"v": 1, "type": "ephemeral", "ts": 0, "payload": {
                "topic": "cursor", "data": {"state": "laser", "x": 1, "y": 2},
            }})
            assert _drain_until_type(learner, "error")["payload"]["code"] == "ERR_FORBIDDEN"


def test_force_view_is_host_only_and_transient_flags_are_not_snapshotted():
    client = TestClient(app)
    room_id, token, code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, token, code)
    view = {"cx": 40, "cy": 50, "w": 1000, "h": 500, "vc": 3, "force": True, "smooth": True}
    with client.websocket_connect(_ws_url(client, room_id, token)) as host:
        _drain_until_type(host, "snapshot")
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as learner:
            _drain_until_type(learner, "snapshot")
            learner.send_json({"v": 1, "type": "view_update", "ts": 0, "payload": view})
            assert _drain_until_type(learner, "error")["payload"]["code"] == "ERR_FORBIDDEN"
            assert manager._room_states[room_id].view_rect.get("vc") != 3
            host.send_json({"v": 1, "type": "view_update", "ts": 0, "payload": view})
            assert _drain_until_type(learner, "view_update")["payload"] == view
    assert asyncio.run(manager.flush_room(room_id, force=True))
    manager._room_states.pop(room_id)
    with client.websocket_connect(_ws_url(client, room_id, learner_token)) as learner:
        snapshot = _drain_until_type(learner, "snapshot")["payload"]["view"]
        assert snapshot == {key: value for key, value in view.items() if key not in {"force", "smooth"}}


def test_native_shapes_and_highlighter_survive_delete_restore_and_eviction():
    client = TestClient(app)
    room_id, token, code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, token, code)
    base = {"x": 20, "y": 40, "w": 120, "h": 80, "z": 2, "rev": 1, "stroke": "#123456", "strokeWidth": 3}
    objects = [
        {**base, "kind": "shape", "id": shape, "shape": shape, "fill": None, "label": "Hello"}
        for shape in ("rect", "ellipse", "triangle")
    ] + [{**base, "kind": "arrow", "id": "arrow", "dir": "tr-bl", "head": "both"}]
    with client.websocket_connect(_ws_url(client, room_id, token)) as host:
        _drain_until_type(host, "snapshot")
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as learner:
            _drain_until_type(learner, "snapshot")
            for obj in objects:
                learner.send_json({"v": 1, "type": "object_add", "ts": 0, "payload": {"obj": obj}})
                assert _drain_until_type(learner, "error")["payload"]["code"] == "ERR_FORBIDDEN"
                host.send_json({"v": 1, "type": "object_add", "ts": 0, "payload": {"obj": obj}})
                assert _drain_until_type(learner, "object_add")["payload"]["obj"]["kind"] == obj["kind"]
                _drain_until_type(host, "ack")
                host.send_json({"v": 1, "type": "object_update", "ts": 0, "payload": {
                    "id": obj["id"], "rev": 1, "patch": {"stroke": "#abcdef"},
                }})
                assert _drain_until_type(learner, "object_update")["payload"]["patch"] == {"stroke": "#abcdef"}
                _drain_until_type(host, "ack")
            learner.send_json({"v": 1, "type": "object_delete", "ts": 0, "payload": {"id": "rect"}})
            assert _drain_until_type(learner, "error")["payload"]["code"] == "ERR_FORBIDDEN"
            for tool in ("pen", "highlighter"):
                host.send_json({"v": 1, "type": "stroke_commit", "ts": 0, "payload": {
                    "id": tool, "pts": [0, 0, 100, 100], "color": "#cccc00", "width": 12, "tool": tool,
                }})
                assert _drain_until_type(learner, "stroke_commit")["payload"]["tool"] == tool
                _drain_until_type(host, "ack")
            host.send_json({"v": 1, "type": "stroke_commit", "ts": 0, "payload": {
                "id": "invalid", "pts": [0, 0, 100, 100], "color": "#ccc", "width": 12, "tool": "invalid",
            }})
            assert _drain_until_type(host, "error")["payload"]["code"] == "ERR_INVALID_MESSAGE"
            for kind in ("object_delete", "restore"):
                host.send_json({"v": 1, "type": kind, "ts": 0, "payload": {"ids": [obj["id"] for obj in objects]}})
                _drain_until_type(host, "ack")
                _drain_until_type(learner, kind)
    assert asyncio.run(manager.flush_room(room_id, force=True))
    stored = asyncio.run(load_room_from_db(room_id))
    assert stored is not None and stored.strokes["highlighter"]["tool"] == "highlighter"
    manager._room_states.pop(room_id)
    with client.websocket_connect(_ws_url(client, room_id, learner_token)) as learner:
        snapshot = _drain_until_type(learner, "snapshot")["payload"]
        assert {obj["id"] for obj in snapshot["objects"]} == {"rect", "ellipse", "triangle", "arrow"}
        assert all(obj["stroke"] == "#abcdef" for obj in snapshot["objects"])
        assert {stroke["tool"] for stroke in snapshot["strokes"]} == {"pen", "highlighter"}


def test_text_obj_bold_align_and_max_length():
    client = TestClient(app)
    room_id, token, code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, token, code)
    text_obj = {
        "id": "txt-1",
        "kind": "text",
        "x": 10,
        "y": 20,
        "w": 200,
        "h": 40,
        "z": 1,
        "rev": 1,
        "text": "नमस्कार",
        "fontSize": 36,
        "bold": True,
        "align": "center",
    }
    with client.websocket_connect(_ws_url(client, room_id, token)) as host:
        _drain_until_type(host, "snapshot")
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as learner:
            _drain_until_type(learner, "snapshot")
            host.send_json({"v": 1, "type": "object_add", "ts": 0, "payload": {"obj": text_obj}})
            added = _drain_until_type(learner, "object_add")["payload"]["obj"]
            assert added["bold"] is True
            assert added["align"] == "center"
            _drain_until_type(host, "ack")

            host.send_json({"v": 1, "type": "object_update", "ts": 0, "payload": {
                "id": "txt-1", "rev": 1, "patch": {"text": "x" * 5001},
            }})
            assert _drain_until_type(host, "error")["payload"]["code"] == "ERR_INVALID_MESSAGE"

            host.send_json({"v": 1, "type": "object_update", "ts": 0, "payload": {
                "id": "txt-1", "rev": 1, "patch": {"align": "right", "bold": False},
            }})
            upd = _drain_until_type(learner, "object_update")["payload"]["patch"]
            assert upd == {"align": "right", "bold": False}
            _drain_until_type(host, "ack")
