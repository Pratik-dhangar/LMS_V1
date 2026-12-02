"""
Authentication, JWT token management, single-use WS tickets, and join-code helpers for v2.
Tokens use HS256 signed with settings.JWT_SECRET and contain claims: roomId, role, sub, exp.
"""
import secrets
import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from jose import JWTError, jwt

from app.core.config import settings
from app.protocol.generated import Role

ALGORITHM = "HS256"
JOIN_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"  # Unambiguous (no 0/O, 1/I/L)
JOIN_CODE_LENGTH = 8
JOIN_CODE_TTL_SECONDS = 86400  # 24 hours
WS_TICKET_TTL_SECONDS = 30.0
JOIN_RATE_LIMIT_MAX = 5
JOIN_RATE_LIMIT_WINDOW_SECONDS = 60.0

# In-memory single-use WebSocket ticket store: ticket -> {roomId, role, sub, exp}
_ws_tickets: dict[str, dict[str, Any]] = {}

# In-memory /join rate limiter: (ip, room_id) -> list of attempt timestamps
_join_attempts: dict[tuple[str, str], list[float]] = {}


def generate_join_code(length: int = JOIN_CODE_LENGTH) -> str:
    """Generate an unambiguous >=8-char join code."""
    return "".join(secrets.choice(JOIN_CODE_ALPHABET) for _ in range(max(8, length)))


def check_join_rate_limit(client_ip: str, room_id: str) -> bool:
    """Allow up to 5 /join attempts per minute per IP and room."""
    now = time.monotonic()
    key = (client_ip or "unknown", room_id)
    attempts = [t for t in _join_attempts.get(key, []) if now - t < JOIN_RATE_LIMIT_WINDOW_SECONDS]
    if len(attempts) >= JOIN_RATE_LIMIT_MAX:
        _join_attempts[key] = attempts
        return False
    attempts.append(now)
    _join_attempts[key] = attempts
    return True


def clear_join_rate_limits() -> None:
    """Reset join rate limit buckets (for tests)."""
    _join_attempts.clear()


def create_room_token(
    room_id: str,
    role: Role | str,
    sub: str | None = None,
    expires_minutes: int = 240,
    display_name: str | None = None,
) -> str:
    """Generate a signed HS256 JWT token with roomId, role, sub, and exp claims."""
    now = datetime.now(UTC)
    expire = now + timedelta(minutes=expires_minutes)
    role_val = role.value if isinstance(role, Role) else str(role)
    subject = sub or (f"trainer_{uuid.uuid4().hex[:12]}" if role_val == "trainer" else str(uuid.uuid4()))
    payload: dict[str, Any] = {
        "roomId": room_id,
        "role": role_val,
        "sub": subject,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    if display_name:
        payload["displayName"] = display_name
    return str(jwt.encode(payload, settings.JWT_SECRET, algorithm=ALGORITHM))


def verify_room_token(
    token: str,
    expected_room_id: str | None = None,
) -> tuple[dict[str, Any] | None, str | None]:
    """
    Verify and decode a JWT token.
    Returns (claims, error_message).
    """
    if not token:
        return None, "Missing authentication token"
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=[ALGORITHM])
    except JWTError as exc:
        return None, f"Invalid or expired token: {exc}"

    token_room = payload.get("roomId")
    role = payload.get("role")
    sub = payload.get("sub")

    if not token_room or not isinstance(token_room, str):
        return None, "Token missing roomId claim"
    if expected_room_id is not None and token_room != expected_room_id:
        return None, "Token roomId mismatch"
    if role not in ("trainer", "learner"):
        return None, f"Invalid role claim: {role}"
    if not sub or not isinstance(sub, str):
        return None, "Token missing sub claim"

    return payload, None


def create_ws_ticket(room_id: str, role: str, sub: str, ttl_seconds: float = WS_TICKET_TTL_SECONDS) -> str:
    """Create a short-lived single-use WebSocket ticket held in memory."""
    now = time.monotonic()
    # Prune expired tickets opportunistically
    expired_keys = [k for k, v in _ws_tickets.items() if v["exp"] <= now]
    for k in expired_keys:
        _ws_tickets.pop(k, None)

    ticket = secrets.token_urlsafe(32)
    _ws_tickets[ticket] = {
        "roomId": room_id,
        "role": role,
        "sub": sub,
        "exp": now + ttl_seconds,
    }
    return ticket


def consume_ws_ticket(ticket: str, expected_room_id: str) -> tuple[dict[str, Any] | None, str | None]:
    """
    Consume a single-use WebSocket ticket.
    Returns (claims, error_message). Always deletes the ticket on lookup.
    """
    if not ticket:
        return None, "Missing ticket"
    entry = _ws_tickets.pop(ticket, None)
    if not entry:
        return None, "Invalid or already used ticket"
    if time.monotonic() > float(entry["exp"]):
        return None, "Ticket expired"
    if entry["roomId"] != expected_room_id:
        return None, "Ticket roomId mismatch"
    return entry, None


def extract_bearer_token(authorization: str | None) -> str | None:
    """Extract JWT token from 'Authorization: Bearer <token>' header."""
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None
