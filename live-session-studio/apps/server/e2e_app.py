"""Playwright-only app with an authenticated socket interruption control."""

from fastapi import Header, HTTPException, Response

from app.v2.auth import extract_bearer_token, verify_room_token
from app.v2.state import manager
from main import app


@app.post('/_e2e/rooms/{room_id}/disconnect-learner', status_code=204)
async def disconnect_learner(room_id: str, authorization: str | None = Header(None)) -> Response:
    claims, error = verify_room_token(extract_bearer_token(authorization) or '', expected_room_id=room_id)
    if error or not claims or claims.get('role') != 'trainer':
        raise HTTPException(status_code=403)
    await manager.close_role_socket(room_id, 'learner', 4408, 'Test reconnect')
    return Response(status_code=204)
