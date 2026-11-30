"""
Authentication and token verification for Live Session Studio v2.
Supports JWT demo tokens and direct query-param credentials for local/testing convenience.
"""
from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple
from jose import jwt, JWTError

from app.core.config import settings
from app.protocol.generated import Role

ALGORITHM = "HS256"


def create_session_token(session_id: str, role: Role, user_id: str = "1", expires_minutes: int = 1440) -> str:
    """Generate a signed JWT token for session participant."""
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=expires_minutes)
    payload = {
        "sub": user_id,
        "session_id": session_id,
        "role": role.value if hasattr(role, "value") else str(role),
        "iat": now.timestamp(),
        "exp": expire.timestamp(),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=ALGORITHM)


def verify_session_token(token: str) -> Optional[dict]:
    """Verify and decode a JWT token."""
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
        return payload
    except JWTError:
        return None


def resolve_participant_identity(
    token: Optional[str] = None,
    role_param: Optional[str] = None,
    user_id_param: Optional[str] = None,
    session_id: Optional[str] = None,
) -> Tuple[Optional[str], Optional[str], Optional[str]]:
    """
    Resolve (role, user_id, error_message).
    Validates token if provided, falls back to role_param for local/demo runs.
    """
    if token:
        payload = verify_session_token(token)
        if not payload:
            return None, None, "Invalid or expired session token"
        
        token_session = payload.get("session_id")
        if session_id and token_session and token_session != session_id:
            return None, None, "Token session mismatch"
        
        role = payload.get("role")
        user_id = str(payload.get("sub", "1"))
        return role, user_id, None

    # Fallback for dev / demo query params
    if role_param:
        role_lower = role_param.lower().strip()
        if role_lower in ("trainer", "learner"):
            user_id = user_id_param or ("1" if role_lower == "trainer" else "2")
            return role_lower, user_id, None
        return None, None, f"Invalid role '{role_param}'. Must be 'trainer' or 'learner'"

    return None, None, "Missing authentication token or role query parameter"
