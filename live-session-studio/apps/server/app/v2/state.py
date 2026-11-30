"""
In-memory connection and session state management for 1-to-1 Live Session Studio.
Strictly 1 Trainer and 1 Learner per session_id.
"""
import asyncio
import logging
import time
from typing import Dict, Optional, Tuple
from fastapi import WebSocket

from app.protocol.generated import PeerState, Role

logger = logging.getLogger(__name__)

# Allowlisted ephemeral topics per role
ALLOWED_EPHEMERAL_TOPICS = {
    "trainer": {
        "view_info",
        "stopwatch",
        "music",
        "qa",
        "calculator",
        "stickers",
        "reactions",
        "wait",
        "freeze",
        "exercise",
    },
    "learner": {
        "view_info",
        "qa",
        "stickers",
        "reactions",
    },
}

# Rate limit configuration: 120 messages per 1.0 second window
RATE_LIMIT_MAX_MESSAGES = 120
RATE_LIMIT_WINDOW_SECONDS = 1.0


class SessionConnection:
    def __init__(self, websocket: WebSocket, session_id: str, role: str, user_id: str):
        self.websocket = websocket
        self.session_id = session_id
        self.role = role
        self.user_id = user_id
        self.connected_at = time.time()
        try:
            self.loop = asyncio.get_running_loop()
        except RuntimeError:
            self.loop = None
        
        # Rate-limiting state
        self._msg_count = 0
        self._window_start = time.time()

    def check_rate_limit(self) -> bool:
        """Returns True if within rate limit, False if exceeded."""
        now = time.time()
        if now - self._window_start > RATE_LIMIT_WINDOW_SECONDS:
            self._window_start = now
            self._msg_count = 0
        self._msg_count += 1
        return self._msg_count <= RATE_LIMIT_MAX_MESSAGES

    async def send_json(self, message: dict) -> bool:
        """Send JSON to client."""
        await self.websocket.send_json(message)
        return True


class RoomConnectionManager:
    """Manages active WebSocket connections for 1-to-1 rooms."""

    def __init__(self):
        # session_id -> { "trainer": SessionConnection, "learner": SessionConnection }
        self._rooms: Dict[str, Dict[str, SessionConnection]] = {}
        self._lock = asyncio.Lock()

    async def connect(
        self,
        websocket: WebSocket,
        session_id: str,
        role: str,
        user_id: str,
    ) -> SessionConnection:
        """Register a new connection, closing previous connection for that role if existing."""
        async with self._lock:
            if session_id not in self._rooms:
                self._rooms[session_id] = {}

            # If existing connection for this role in this room, close it
            existing = self._rooms[session_id].get(role)
            if existing:
                try:
                    await existing.websocket.close(code=1000, reason="Superseded by new session connection")
                except Exception:
                    pass

            conn = SessionConnection(websocket, session_id, role, user_id)
            self._rooms[session_id][role] = conn
            logger.info(f"[{session_id}] {role.upper()} connected (user_id={user_id}). Total in room: {len(self._rooms[session_id])}")
            return conn

    async def disconnect(self, session_id: str, role: str) -> None:
        """Remove a participant on disconnect."""
        async with self._lock:
            if session_id in self._rooms:
                self._rooms[session_id].pop(role, None)
                if not self._rooms[session_id]:
                    self._rooms.pop(session_id, None)
                logger.info(f"[{session_id}] {role.upper()} disconnected.")

    def get_peer(self, session_id: str, role: str) -> Optional[SessionConnection]:
        """Get the peer's connection (learner for trainer, trainer for learner)."""
        peer_role = "learner" if role == "trainer" else "trainer"
        room = self._rooms.get(session_id, {})
        return room.get(peer_role)

    def get_peer_state(self, session_id: str, role: str) -> PeerState:
        """Determine peer state for client."""
        peer = self.get_peer(session_id, role)
        if peer:
            return PeerState.connected
        return PeerState.waiting

    async def send_to_peer(self, session_id: str, sender_role: str, message: dict) -> bool:
        """Relay a message to the other participant in the 1-to-1 room."""
        peer = self.get_peer(session_id, sender_role)
        if peer:
            try:
                await peer.send_json(message)
                return True
            except Exception as e:
                logger.warning(f"[{session_id}] Error sending to peer: {e}")
                return False
        return False

    async def send_to_self(self, conn: SessionConnection, message: dict) -> bool:
        """Send a message directly to a client."""
        try:
            await conn.send_json(message)
            return True
        except Exception as e:
            logger.warning(f"[{conn.session_id}] Error sending to client: {e}")
            return False

    async def broadcast_both(self, session_id: str, message: dict) -> None:
        """Send message to all active participants in the room."""
        room = self._rooms.get(session_id, {})
        for r, conn in list(room.items()):
            try:
                await conn.send_json(message)
            except Exception as e:
                logger.warning(f"[{session_id}] Broadcast error to {r}: {e}")


manager = RoomConnectionManager()
