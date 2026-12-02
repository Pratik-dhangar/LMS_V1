from starlette.testclient import TestClient

from app.v2 import routes
from app.v2.auth import generate_join_code
from main import app


def test_join_by_code_returns_room_and_preserves_admission() -> None:
    with TestClient(app) as client:
        room = client.post('/api/v2/rooms').json()
        source = {'joinCode': room['learnerJoinCode'].lower(), 'displayName': 'Morgan'}
        response = client.post('/api/v2/rooms/join', json=source)
        assert response.status_code == 200
        joined = response.json()
        assert joined['roomId'] == room['roomId']
        assert joined['state'] == 'waiting'
        assert joined['learnerToken']
        trainer_details = client.get(
            f"/api/v2/rooms/{room['roomId']}", headers={'Authorization': f"Bearer {room['trainerToken']}"},
        ).json()
        learner_details = client.get(
            f"/api/v2/rooms/{room['roomId']}", headers={'Authorization': f"Bearer {joined['learnerToken']}"},
        ).json()
        assert trainer_details['createdAt'] > 0
        assert trainer_details['learnerName'] == 'Morgan'
        assert learner_details['learnerName'] is None
        admitted = client.post(
            f"/api/v2/rooms/{room['roomId']}/admit",
            headers={'Authorization': f"Bearer {room['trainerToken']}"},
        )
        assert admitted.status_code == 200
        assert client.post('/api/v2/rooms/join', json=source).status_code == 409


def test_join_by_code_rejects_ambiguous_and_invalid_codes(monkeypatch) -> None:
    code = generate_join_code()
    monkeypatch.setattr(routes, 'generate_join_code', lambda: code)
    with TestClient(app) as client:
        assert client.post('/api/v2/rooms').status_code == 201
        assert client.post('/api/v2/rooms').status_code == 201
        for invalid in (code, 'not-a-code'):
            response = client.post('/api/v2/rooms/join', json={'joinCode': invalid})
            assert response.status_code == 403
            assert 'learnerToken' not in response.json()
        oversized = client.post('/api/v2/rooms/join', json={'joinCode': code, 'displayName': 'A' * 101})
        assert oversized.status_code == 422
