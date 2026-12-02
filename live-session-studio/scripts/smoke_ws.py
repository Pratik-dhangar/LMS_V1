"""
End-to-end smoke test for Live Session Studio v2 (Phase 2c):
1. Create room (POST /api/v2/rooms)
2. Learner joins (POST /api/v2/rooms/{roomId}/join)
3. Trainer admits learner (POST /api/v2/rooms/{roomId}/admit)
4. Issue single-use WS tickets (POST /api/v2/rooms/{roomId}/ws-ticket)
5. Trainer draws a stroke; enables draw; Learner draws a stroke
6. Learner calls /rejoin, trainer & learner reconnect via new tickets, print snapshot summary.

Usage:
  python scripts/smoke_ws.py --in-process
  python scripts/smoke_ws.py --base-url http://127.0.0.1:8002
"""
import argparse
import asyncio
import json
import os
import sys
import time
import uuid
from pathlib import Path


def _get_ticket(client, room_id: str, token: str) -> str:
    res = client.post(
        f"/api/v2/rooms/{room_id}/ws-ticket",
        headers={"Authorization": f"Bearer {token}"},
    )
    res.raise_for_status()
    return str(res.json()["ticket"])


def run_in_process() -> None:
    server_dir = Path(__file__).resolve().parent.parent / "apps" / "server"
    os.chdir(server_dir)
    sys.path.insert(0, str(server_dir))
    os.environ.setdefault("TESTING", "1")

    from starlette.testclient import TestClient
    from main import app

    client_t = TestClient(app)
    client_l = TestClient(app)

    # 1. Create room
    res = client_t.post("/api/v2/rooms")
    res.raise_for_status()
    room_data = res.json()
    room_id = room_data["roomId"]
    trainer_token = room_data["trainerToken"]
    join_code = room_data["learnerJoinCode"]
    print(f"[1] Created room={room_id}, joinCode={join_code}")

    # 2. Learner joins
    j_res = client_l.post(
        f"/api/v2/rooms/{room_id}/join",
        json={"joinCode": join_code, "displayName": "Smoke Learner"},
    )
    j_res.raise_for_status()
    learner_token = j_res.json()["learnerToken"]
    print(f"[2] Learner joined (state={j_res.json()['state']})")

    # 3. Admit learner
    a_res = client_t.post(
        f"/api/v2/rooms/{room_id}/admit",
        headers={"Authorization": f"Bearer {trainer_token}"},
    )
    a_res.raise_for_status()
    print(f"[3] Trainer admitted learner (state={a_res.json()['state']})")

    # 4 & 5. Connect via single-use WS tickets, trainer draws, learner draws
    t_ticket = _get_ticket(client_t, room_id, trainer_token)
    l_ticket = _get_ticket(client_l, room_id, learner_token)
    with client_t.websocket_connect(f"/ws/v2/{room_id}?ticket={t_ticket}") as t_ws:
        t_ws.receive_json()  # snapshot
        t_ws.receive_json()  # peer

        with client_l.websocket_connect(f"/ws/v2/{room_id}?ticket={l_ticket}") as l_ws:
            l_ws.receive_json()  # snapshot
            l_ws.receive_json()  # peer
            t_ws.receive_json()  # peer connected

            t_stroke_id = f"smoke_t_{uuid.uuid4().hex[:6]}"
            t_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "ts": int(time.time() * 1000),
                "payload": {"id": t_stroke_id, "pts": [0.0, 0.0, 50.0, 50.0, 100.0, 100.0], "color": "#e11d48", "width": 3.0},
            })
            assert t_ws.receive_json()["type"] == "ack"
            assert l_ws.receive_json()["type"] == "stroke_commit"
            print(f"[4] Trainer drew stroke {t_stroke_id}")

            t_ws.send_json({
                "v": 1,
                "type": "tool_access",
                "ts": int(time.time() * 1000),
                "payload": {"select": True, "drag": True, "draw": True, "view": True},
            })
            assert t_ws.receive_json()["type"] == "ack"
            assert l_ws.receive_json()["type"] == "tool_access"

            l_stroke_id = f"smoke_l_{uuid.uuid4().hex[:6]}"
            l_ws.send_json({
                "v": 1,
                "type": "stroke_commit",
                "ts": int(time.time() * 1000),
                "payload": {"id": l_stroke_id, "pts": [10.0, 90.0, 90.0, 10.0], "color": "#2563eb", "width": 3.0},
            })
            assert l_ws.receive_json()["type"] == "ack"
            assert t_ws.receive_json()["type"] == "stroke_commit"
            print(f"[5] Learner drew stroke {l_stroke_id}")

    # 6. Learner exchanges token via /rejoin, reconnects via new ticket, print snapshot summary
    rj_res = client_l.post(
        f"/api/v2/rooms/{room_id}/rejoin",
        headers={"Authorization": f"Bearer {learner_token}"},
    )
    rj_res.raise_for_status()
    refreshed_learner_token = rj_res.json()["learnerToken"]
    l_ticket_2 = _get_ticket(client_l, room_id, refreshed_learner_token)

    with client_l.websocket_connect(f"/ws/v2/{room_id}?ticket={l_ticket_2}") as l_ws2:
        snap = l_ws2.receive_json()["payload"]
        print(
            f"[6] Rejoined & reconnected snapshot summary: rev={snap['rev']}, "
            f"objects={len(snap['objects'])}, strokes={len(snap['strokes'])}, "
            f"toolAccess={snap['toolAccess']}"
        )


async def run_live(base_url: str) -> None:
    import httpx
    import websockets

    ws_base = base_url.replace("http://", "ws://").replace("https://", "wss://")
    async with httpx.AsyncClient(base_url=base_url) as http:
        res = await http.post("/api/v2/rooms")
        res.raise_for_status()
        room = res.json()
        room_id = room["roomId"]
        trainer_token = room["trainerToken"]
        join_code = room["learnerJoinCode"]
        print(f"[1] Created room={room_id}, joinCode={join_code}")

        j_res = await http.post(
            f"/api/v2/rooms/{room_id}/join",
            json={"joinCode": join_code, "displayName": "Smoke Learner"},
        )
        j_res.raise_for_status()
        learner_token = j_res.json()["learnerToken"]
        print(f"[2] Learner joined (state={j_res.json()['state']})")

        a_res = await http.post(
            f"/api/v2/rooms/{room_id}/admit",
            headers={"Authorization": f"Bearer {trainer_token}"},
        )
        a_res.raise_for_status()
        print(f"[3] Trainer admitted learner (state={a_res.json()['state']})")

        t_tkt = (await http.post(f"/api/v2/rooms/{room_id}/ws-ticket", headers={"Authorization": f"Bearer {trainer_token}"})).json()["ticket"]
        l_tkt = (await http.post(f"/api/v2/rooms/{room_id}/ws-ticket", headers={"Authorization": f"Bearer {learner_token}"})).json()["ticket"]

        async with websockets.connect(f"{ws_base}/ws/v2/{room_id}?ticket={t_tkt}") as t_ws:
            await t_ws.recv()
            await t_ws.recv()
            async with websockets.connect(f"{ws_base}/ws/v2/{room_id}?ticket={l_tkt}") as l_ws:
                await l_ws.recv()
                await l_ws.recv()
                await t_ws.recv()

                t_stroke_id = f"smoke_t_{uuid.uuid4().hex[:6]}"
                await t_ws.send(json.dumps({
                    "v": 1, "type": "stroke_commit", "ts": int(time.time() * 1000),
                    "payload": {"id": t_stroke_id, "pts": [0.0, 0.0, 100.0, 100.0], "color": "#e11d48", "width": 3.0},
                }))
                await t_ws.recv()
                await l_ws.recv()
                print(f"[4] Trainer drew stroke {t_stroke_id}")

                await t_ws.send(json.dumps({
                    "v": 1, "type": "tool_access", "ts": int(time.time() * 1000),
                    "payload": {"select": True, "drag": True, "draw": True, "view": True},
                }))
                await t_ws.recv()
                await l_ws.recv()

                l_stroke_id = f"smoke_l_{uuid.uuid4().hex[:6]}"
                await l_ws.send(json.dumps({
                    "v": 1, "type": "stroke_commit", "ts": int(time.time() * 1000),
                    "payload": {"id": l_stroke_id, "pts": [10.0, 90.0, 90.0, 10.0], "color": "#2563eb", "width": 3.0},
                }))
                await l_ws.recv()
                await t_ws.recv()
                print(f"[5] Learner drew stroke {l_stroke_id}")

        rj_res = await http.post(f"/api/v2/rooms/{room_id}/rejoin", headers={"Authorization": f"Bearer {learner_token}"})
        rj_res.raise_for_status()
        refreshed = rj_res.json()["learnerToken"]
        l_tkt_2 = (await http.post(f"/api/v2/rooms/{room_id}/ws-ticket", headers={"Authorization": f"Bearer {refreshed}"})).json()["ticket"]

        async with websockets.connect(f"{ws_base}/ws/v2/{room_id}?ticket={l_tkt_2}") as l_ws2:
            snap = json.loads(await l_ws2.recv())["payload"]
            print(
                f"[6] Rejoined & reconnected snapshot summary: rev={snap['rev']}, "
                f"objects={len(snap['objects'])}, strokes={len(snap['strokes'])}, "
                f"toolAccess={snap['toolAccess']}"
            )


def main() -> None:
    parser = argparse.ArgumentParser(description="Live Session Studio v2 WebSocket smoke test")
    parser.add_argument("--base-url", default="http://127.0.0.1:8002", help="Server base URL")
    parser.add_argument("--in-process", action="store_true", help="Run against in-process FastAPI app")
    args = parser.parse_args()

    if args.in_process:
        run_in_process()
    else:
        asyncio.run(run_live(args.base_url))


if __name__ == "__main__":
    main()
