"""
Tests for Part A & Addendum A:
- Trainer-only `clear` (strokes, objects, all) + learner ERR_FORBIDDEN
- Restore semantics on `stroke_commit` and `object_add` (for deleted IDs) + idempotency for active IDs
- Snapshot `view.vc` preservation and relay
"""
import asyncio
import time

from starlette.testclient import TestClient

from app.v2.persistence import load_room_from_db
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
        if msg["type"] == "error" and target_type != "error":
            raise AssertionError(f"Unexpected error while waiting for {target_type}: {msg}")
    raise AssertionError(f"Did not receive message of type {target_type}")


def test_clear_scopes_and_learner_forbidden():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        snap = t_ws.receive_json()
        assert snap["type"] == "snapshot"
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            _drain_until_type(l_ws, "snapshot")
            _drain_until_type(t_ws, "peer")

            # Add stroke and object
            t_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "id": "sc1",
                "ts": int(time.time() * 1000),
                "payload": {"id": "s1", "pts": [0, 0, 10, 10], "color": "#000", "width": 2},
            })
            _drain_until_type(t_ws, "ack")
            _drain_until_type(l_ws, "stroke_commit")

            t_ws.send_json({
                "v": 1,
                "type": "object_add",
                "id": "oa1",
                "ts": int(time.time() * 1000),
                "payload": {
                    "obj": {
                        "id": "o1",
                        "kind": "text",
                        "x": 10,
                        "y": 10,
                        "w": 100,
                        "h": 40,
                        "z": 1,
                        "rev": 1,
                        "text": "hello",
                    }
                },
            })
            _drain_until_type(t_ws, "ack")
            _drain_until_type(l_ws, "object_add")

            # Learner clear -> ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "clear",
                "id": "lc1",
                "ts": int(time.time() * 1000),
                "payload": {"scope": "all"},
            })
            err = _drain_until_type(l_ws, "error")
            assert err["payload"]["code"] == "ERR_FORBIDDEN"

            l_ws.send_json({
                "v": 1, "type": "stroke_begin", "ts": 0,
                "payload": {"id": "interrupted", "color": "#000", "width": 2, "tool": "pen"},
            })
            _drain_until_type(t_ws, "stroke_begin")

            # Trainer clear strokes -> only strokes cleared, object remains
            t_ws.send_json({
                "v": 1,
                "type": "clear",
                "id": "tc1",
                "ts": int(time.time() * 1000),
                "payload": {"scope": "strokes"},
            })
            ack1 = _drain_until_type(t_ws, "ack")
            relayed1 = _drain_until_type(l_ws, "clear")
            assert relayed1["payload"]["scope"] == "strokes"
            assert ack1["payload"]["rev"] > 0
            l_ws.send_json({
                "v": 1, "type": "stroke_commit", "ts": 0,
                "payload": {"id": "interrupted", "pts": [0, 0, 20, 20], "color": "#000", "width": 2},
            })
            assert _drain_until_type(l_ws, "ack")["payload"]["rev"] == ack1["payload"]["rev"]

        # Reconnect learner -> snapshot has 0 strokes, 1 object
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws2:
            snap2 = _drain_until_type(l_ws2, "snapshot")
            assert snap2["payload"]["strokes"] == []
            assert len(snap2["payload"]["objects"]) == 1

            # Trainer clear all -> everything cleared
            t_ws.send_json({
                "v": 1,
                "type": "clear",
                "id": "tc2",
                "ts": int(time.time() * 1000),
                "payload": {"scope": "all"},
            })
            _drain_until_type(t_ws, "ack")
            _drain_until_type(l_ws2, "clear")

        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws3:
            snap3 = _drain_until_type(l_ws3, "snapshot")
            assert snap3["payload"]["strokes"] == []
            assert snap3["payload"]["objects"] == []


def test_restore_semantics_and_idempotency():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        assert t_ws.receive_json()["type"] == "snapshot"

        # 1. Commit stroke s_restore, delete it, then restore with same id & new content
        t_ws.send_json({
            "v": 1,
            "type": "stroke_commit",
            "id": "m1",
            "ts": int(time.time() * 1000),
            "payload": {"id": "s_restore", "pts": [0, 0, 50, 50], "color": "#111", "width": 2},
        })
        ack_s1 = _drain_until_type(t_ws, "ack")

        # Idempotent active stroke_commit -> ack without changing rev or content
        t_ws.send_json({
            "v": 1,
            "type": "stroke_commit",
            "id": "m1_dup",
            "ts": int(time.time() * 1000),
            "payload": {"id": "s_restore", "pts": [99, 99, 100, 100], "color": "#fff", "width": 8},
        })
        ack_dup = _drain_until_type(t_ws, "ack")
        assert ack_dup["payload"]["rev"] == ack_s1["payload"]["rev"]

        # Delete stroke
        t_ws.send_json({
            "v": 1,
            "type": "object_delete",
            "id": "m2",
            "ts": int(time.time() * 1000),
            "payload": {"id": "s_restore"},
        })
        ack_del = _drain_until_type(t_ws, "ack")
        assert ack_del["payload"]["rev"] > ack_s1["payload"]["rev"]

        # Restore stroke with same id
        t_ws.send_json({
            "v": 1,
            "type": "stroke_commit",
            "id": "m3",
            "ts": int(time.time() * 1000),
            "payload": {"id": "s_restore", "pts": [10, 10, 80, 80], "color": "#222", "width": 4},
        })
        ack_res = _drain_until_type(t_ws, "ack")
        assert ack_res["payload"]["rev"] > ack_del["payload"]["rev"]

        # 2. Add object o_restore, test idempotency, delete, and restore
        t_ws.send_json({
            "v": 1,
            "type": "object_add",
            "id": "o_add1",
            "ts": int(time.time() * 1000),
            "payload": {
                "obj": {
                    "id": "o_restore",
                    "kind": "text",
                    "x": 20,
                    "y": 30,
                    "w": 120,
                    "h": 50,
                    "z": 1,
                    "rev": 1,
                    "text": "first",
                }
            },
        })
        ack_o1 = _drain_until_type(t_ws, "ack")

        # Idempotent active object_add
        t_ws.send_json({
            "v": 1,
            "type": "object_add",
            "id": "o_add_dup",
            "ts": int(time.time() * 1000),
            "payload": {
                "obj": {
                    "id": "o_restore",
                    "kind": "text",
                    "x": 999,
                    "y": 999,
                    "w": 120,
                    "h": 50,
                    "z": 1,
                    "rev": 1,
                    "text": "should_not_overwrite",
                }
            },
        })
        ack_o_dup = _drain_until_type(t_ws, "ack")
        assert ack_o_dup["payload"]["rev"] == ack_o1["payload"]["rev"]

        t_ws.send_json({
            "v": 1,
            "type": "object_delete",
            "id": "o_del1",
            "ts": int(time.time() * 1000),
            "payload": {"id": "o_restore"},
        })
        _drain_until_type(t_ws, "ack")

        t_ws.send_json({
            "v": 1,
            "type": "object_add",
            "id": "o_res1",
            "ts": int(time.time() * 1000),
            "payload": {
                "obj": {
                    "id": "o_restore",
                    "kind": "text",
                    "x": 40,
                    "y": 50,
                    "w": 120,
                    "h": 50,
                    "z": 1,
                    "rev": 1,
                    "text": "restored",
                }
            },
        })
        _drain_until_type(t_ws, "ack")

        # Flush & reload from DB to verify persistence of restored items
        asyncio.run(manager.flush_all())
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            snap = _drain_until_type(l_ws, "snapshot")
            assert len(snap["payload"]["strokes"]) == 1
            assert snap["payload"]["strokes"][0]["id"] == "s_restore"
            assert snap["payload"]["strokes"][0]["color"] == "#222"
            assert len(snap["payload"]["objects"]) == 1
            assert snap["payload"]["objects"][0]["id"] == "o_restore"
            assert snap["payload"]["objects"][0]["text"] == "restored"


def test_view_update_vc_relayed_and_stored_in_snapshot():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        assert t_ws.receive_json()["type"] == "snapshot"
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            _drain_until_type(l_ws, "snapshot")

            t_ws.send_json({
                "v": 1,
                "type": "view_update",
                "ts": int(time.time() * 1000),
                "payload": {"cx": 150, "cy": 250, "w": 1440, "h": 900, "vc": 7},
            })
            relayed = _drain_until_type(l_ws, "view_update")
            assert relayed["payload"]["vc"] == 7

        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws2:
            snap = _drain_until_type(l_ws2, "snapshot")
            assert snap["payload"]["view"]["vc"] == 7


def test_stroke_edit_preserves_author_and_persists_both_versions():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)
    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as trainer:
        _drain_until_type(trainer, "snapshot")
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as learner:
            _drain_until_type(learner, "snapshot")
            learner.send_json({
                "v": 1, "type": "stroke_commit", "ts": 0,
                "payload": {"id": "original", "pts": [0, 0, 100, 0], "color": "#abc", "width": 4},
            })
            _drain_until_type(learner, "ack")
            _drain_until_type(trainer, "stroke_commit")

            edit = {
                "v": 1, "type": "stroke_edit", "id": "cut", "ts": 0,
                "payload": {
                    "removeIds": ["original"],
                    "fragments": [
                        {"id": "left", "sourceId": "original", "pts": [0, 0, 25, 0]},
                        {"id": "right", "sourceId": "original", "pts": [75, 0, 100, 0]},
                    ],
                },
            }
            learner.send_json(edit)
            assert _drain_until_type(learner, "error")["payload"]["code"] == "ERR_FORBIDDEN"

            trainer.send_json(edit)
            cut = _drain_until_type(trainer, "stroke_edit")["payload"]
            assert _drain_until_type(learner, "stroke_edit")["payload"] == cut
            assert cut["removeIds"] == ["original"]
            assert {s["id"] for s in cut["strokes"]} == {"left", "right"}
            assert all(s["author"] == "learner" and s["color"] == "#abc" and s["width"] == 4 for s in cut["strokes"])
            revision = _drain_until_type(trainer, "ack")["payload"]["rev"]
            trainer.send_json(edit)
            assert _drain_until_type(trainer, "ack")["payload"]["rev"] == revision

            assert asyncio.run(manager.flush_room(room_id, force=True))
            stored = asyncio.run(load_room_from_db(room_id))
            assert stored is not None
            assert set(stored.strokes) == {"left", "right"}
            assert set(stored.deleted_strokes) == {"original"}

            trainer.send_json({
                "v": 1, "type": "stroke_edit", "ts": 0,
                "payload": {"removeIds": ["left", "right"], "restoreIds": ["original"]},
            })
            restored = _drain_until_type(learner, "stroke_edit")["payload"]
            assert restored["strokes"] == [
                {"id": "original", "pts": [0, 0, 100, 0], "color": "#abc", "width": 4, "author": "learner", "tool": "pen"}
            ]


def test_bucket_delete_archives_current_contents_and_restores_the_same_group():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)
    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as trainer:
        _drain_until_type(trainer, "snapshot")
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as learner:
            _drain_until_type(learner, "snapshot")

            def send(kind: str, payload: dict) -> None:
                trainer.send_json({"v": 1, "type": kind, "ts": 0, "payload": payload})

            geometry = {"x": 10, "y": 10, "w": 100, "h": 100, "z": 1, "rev": 1}
            send("object_add", {"obj": {**geometry, "id": "bucket", "kind": "bucket", "label": "Bin", "color": "#123"}})
            _drain_until_type(trainer, "ack")
            _drain_until_type(learner, "object_add")
            for obj_id, bucket_id in [("inside", "bucket"), ("previous", "bucket"), ("loose", None)]:
                send("object_add", {"obj": {
                    **geometry, "id": obj_id, "kind": "text", "text": obj_id, "bucketId": bucket_id,
                }})
                _drain_until_type(trainer, "ack")
                _drain_until_type(learner, "object_add")

            send("object_delete", {"id": "previous"})
            _drain_until_type(trainer, "ack")
            _drain_until_type(learner, "object_delete")

            for _ in range(2):
                send("object_delete", {"id": "bucket"})
                for peer in (trainer, learner):
                    assert _drain_until_type(peer, "object_delete")["payload"] == {"ids": ["bucket", "inside"]}
                _drain_until_type(trainer, "ack")

            assert asyncio.run(manager.flush_room(room_id, force=True))
            stored = asyncio.run(load_room_from_db(room_id))
            assert stored is not None
            assert set(stored.objects) == {"loose"}
            assert stored.deleted_objects["inside"]["bucketId"] == "bucket"

            learner.send_json({"v": 1, "type": "object_update", "ts": 0, "payload": {
                "id": "loose", "rev": 1, "patch": {"bucketId": "bucket"},
            }})
            assert _drain_until_type(learner, "error")["payload"]["code"] == "ERR_STALE_REVISION"

            send("restore", {"ids": ["bucket", "inside"], "includeObjects": True})
            for peer in (trainer, learner):
                objects = _drain_until_type(peer, "restore")["payload"]["objects"]
                assert [obj["id"] for obj in objects] == ["bucket", "inside"]
                assert objects[1]["bucketId"] == "bucket"
                assert "_deletedBucketIds" not in objects[0]


def test_batch_object_delete_and_restore_including_learner_forbidden_and_rate_limit():
    client = TestClient(app)
    room_id, trainer_token, join_code = _create_room(client)
    learner_token = _join_and_admit(client, room_id, trainer_token, join_code)

    with client.websocket_connect(_ws_url(client, room_id, trainer_token)) as t_ws:
        assert t_ws.receive_json()["type"] == "snapshot"
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws:
            _drain_until_type(l_ws, "snapshot")
            _drain_until_type(t_ws, "peer")

            # Add 2 strokes and 1 object
            for sid in ("bs1", "bs2"):
                t_ws.send_json({
                    "v": 1,
                    "type": "stroke_commit",
                    "id": f"sc_{sid}",
                    "ts": int(time.time() * 1000),
                    "payload": {"id": sid, "pts": [0, 0, 10, 10], "color": "#000", "width": 2},
                })
                _drain_until_type(t_ws, "ack")
                _drain_until_type(l_ws, "stroke_commit")

            t_ws.send_json({
                "v": 1,
                "type": "object_add",
                "id": "oa_b1",
                "ts": int(time.time() * 1000),
                "payload": {
                    "obj": {
                        "id": "bo1",
                        "kind": "text",
                        "x": 10,
                        "y": 10,
                        "w": 100,
                        "h": 40,
                        "z": 1,
                        "rev": 1,
                        "text": "batch",
                    }
                },
            })
            _drain_until_type(t_ws, "ack")
            _drain_until_type(l_ws, "object_add")

            # Batch object_delete {ids}
            t_ws.send_json({
                "v": 1,
                "type": "object_delete",
                "id": "del_batch",
                "ts": int(time.time() * 1000),
                "payload": {"ids": ["bs1", "bs2", "bo1"]},
            })
            _drain_until_type(t_ws, "ack")
            relayed_del = _drain_until_type(l_ws, "object_delete")
            assert relayed_del["payload"] == {"ids": ["bs1", "bs2", "bo1"]}

            # Learner restore -> ERR_FORBIDDEN
            l_ws.send_json({
                "v": 1,
                "type": "restore",
                "id": "l_res",
                "ts": int(time.time() * 1000),
                "payload": {"ids": ["bs1"]},
            })
            err = _drain_until_type(l_ws, "error")
            assert err["payload"]["code"] == "ERR_FORBIDDEN"

            # Trainer restore {ids} un-deletes strokes & object, bumps object rev
            t_ws.send_json({
                "v": 1,
                "type": "restore",
                "id": "t_res",
                "ts": int(time.time() * 1000),
                "payload": {"ids": ["bs1", "bs2", "bo1"]},
            })
            _drain_until_type(t_ws, "ack")
            relayed_res = _drain_until_type(l_ws, "restore")
            assert relayed_res["payload"] == {"ids": ["bs1", "bs2", "bo1"]}

        # Flush & reload snapshot: restored items present and bo1.rev bumped from 1 -> 2
        asyncio.run(manager.flush_all())
        with client.websocket_connect(_ws_url(client, room_id, learner_token)) as l_ws2:
            snap = _drain_until_type(l_ws2, "snapshot")
            assert {s["id"] for s in snap["payload"]["strokes"]} == {"bs1", "bs2"}
            assert len(snap["payload"]["objects"]) == 1
            assert snap["payload"]["objects"][0]["id"] == "bo1"
            assert snap["payload"]["objects"][0]["rev"] == 2

        # > 2000 ids rejected by protocol validation
        t_ws.send_json({
            "v": 1,
            "type": "restore",
            "id": "t_too_many",
            "ts": int(time.time() * 1000),
            "payload": {"ids": [f"s_{i}" for i in range(2001)]},
        })
        err_many = _drain_until_type(t_ws, "error")
        assert err_many["payload"]["code"] == "ERR_INVALID_MESSAGE"

        # Single restore of 1000 ids counts as 1 rate-limit unit (no ERR_RATE_LIMITED)
        t_ws.send_json({
            "v": 1,
            "type": "restore",
            "id": "t_1000",
            "ts": int(time.time() * 1000),
            "payload": {"ids": [f"s_{i}" for i in range(1000)]},
        })
        ack_1000 = _drain_until_type(t_ws, "ack")
        assert ack_1000["id"] == "t_1000"
