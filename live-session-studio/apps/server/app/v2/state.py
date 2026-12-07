"""
In-memory room state, write-behind buffer with retry/eviction, bounded per-connection writer,
rate limiting, and 1-to-1 connection management.
"""
import asyncio
import copy
import logging
import math
import time
from collections import deque
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from app.core.config import settings
from app.protocol.generated import ErrorCode, PeerState
from app.v2 import persistence
from app.v2.logging_utils import v2_log
from app.v2.persistence import (
    DEFAULT_TOOL_ACCESS,
    DEFAULT_VIEW,
    LoadedRoomData,
    PendingChanges,
)
from app.v2.rdp import simplify_stroke_points

logger = logging.getLogger(__name__)

# Allowlisted ephemeral topics per role (single source of truth matching docs/protocol.md)
TRAINER_EPHEMERAL_TOPICS: frozenset[str] = frozenset({
    "cursor",
    "bring_view",
    "signal_ack",
    "prompt",
    "qa_open",
    "qa_close",
    "freeze",
    "wait",
    "stopwatch",
    "music",
    "calculator",
    "sticker",
    "sticker_pop",
    "reaction",
    "prompt_meter",
    "reinforcement",
    "media_state",
    "media_state_peer",
    "view_info",
    "rtc_offer",
    "rtc_answer",
    "rtc_ice",
    "rtc_hangup",
    "ping",
    "pong",
})

LEARNER_EPHEMERAL_TOPICS: frozenset[str] = frozenset({
    "cursor",
    "learner_signal",
    "signal",
    "qa_answer",
    "qa_submit",
    "sticker_pop",
    "calc_op",
    "media_state_peer",
    "view_info",
    "rtc_offer",
    "rtc_answer",
    "rtc_ice",
    "rtc_hangup",
    "ping",
    "pong",
})

ALLOWED_EPHEMERAL_TOPICS: dict[str, frozenset[str]] = {
    "trainer": TRAINER_EPHEMERAL_TOPICS,
    "learner": LEARNER_EPHEMERAL_TOPICS,
}

SNAPSHOT_EPHEMERAL_TOPICS: frozenset[str] = frozenset({
    "freeze",
    "wait",
    "stopwatch",
    "calculator",
    "music",
    "qa_open",
    "prompt_meter",
    "reinforcement",
})

RTC_MAX_PAYLOAD_BYTES = 16 * 1024

LEARNER_ALLOWED_PATCH_KEYS: set[str] = {"x", "y", "bucketId"}
DRAG_POSITION_PATCH_KEYS: set[str] = {"x", "y", "w", "h", "bucketId"}
LIVE_ONLY_MESSAGE_TYPES: set[str] = {"stroke_begin", "stroke_points", "view_update", "ephemeral"}

WRITER_QUEUE_MAXSIZE = 500
RATE_LIMIT_MAX_MESSAGES = 100
RATE_LIMIT_WINDOW_SECONDS = 1.0


class InMemoryRoomState:
    """Authoritative in-memory state for a single 1-to-1 room with write-behind queue."""

    def __init__(self, data: LoadedRoomData):
        self.room_id = data.room_id
        self.join_code = data.join_code
        self.status = data.status
        self.admission_state = data.admission_state
        self.learner_id = data.learner_id
        self.learner_display_name = data.learner_display_name
        self.created_at_ts = data.created_at_ts
        self.rev = data.rev
        self.view_rect: dict[str, Any] = dict(data.view_rect)
        self.tool_access: dict[str, bool] = dict(data.tool_access)
        self.objects: dict[str, dict[str, Any]] = copy.deepcopy(data.objects)
        self.strokes: dict[str, dict[str, Any]] = copy.deepcopy(data.strokes)
        self.deleted_objects: dict[str, dict[str, Any]] = copy.deepcopy(data.deleted_objects)
        self.deleted_strokes: dict[str, dict[str, Any]] = copy.deepcopy(data.deleted_strokes)
        self.live_stroke_ids: dict[str, str] = {}
        self.cleared_live_stroke_ids: deque[str] = deque(maxlen=256)
        self.object_last_writer: dict[str, str] = {}
        self.ephemeral_state: dict[str, dict[str, Any]] = {}

        self.last_activity_at: float = time.monotonic()
        self.retry_backoff: float = 0.0
        self.next_flush_at: float = 0.0

        self._pending = PendingChanges(
            room_rev=self.rev,
            view_rect=dict(self.view_rect),
            tool_access=dict(self.tool_access),
            status=self.status,
            admission_state=self.admission_state,
            learner_id=self.learner_id,
            learner_display_name=self.learner_display_name,
        )
        self._dirty = False

    def touch(self) -> None:
        self.last_activity_at = time.monotonic()

    def _sync_meta_to_pending(self) -> None:
        self.touch()
        self._pending.dirty_room_meta = True
        self._pending.room_rev = self.rev
        self._pending.view_rect = dict(self.view_rect)
        self._pending.tool_access = dict(self.tool_access)
        self._pending.status = self.status
        self._pending.admission_state = self.admission_state
        self._pending.learner_id = self.learner_id
        self._pending.learner_display_name = self.learner_display_name
        self._dirty = True

    def mark_meta_updated(self) -> None:
        self._sync_meta_to_pending()

    def update_ephemeral_state(self, topic: str, data: dict[str, Any]) -> None:
        """Update in-memory last-known ephemeral state for snapshot restoration (never persisted to DB)."""
        if topic in SNAPSHOT_EPHEMERAL_TOPICS:
            self.ephemeral_state[topic] = copy.deepcopy(data)
        elif topic == "media_state":
            object_id = data.get("id")
            if isinstance(object_id, str) and 0 < len(object_id) <= 100:
                key = f"media_state:{object_id}"
                if key in self.ephemeral_state or len(self.ephemeral_state) < 500:
                    self.ephemeral_state[key] = copy.deepcopy(data)
        elif topic == "qa_close":
            open_qa = self.ephemeral_state.get("qa_open")
            if open_qa is not None and (
                "id" not in data or "id" not in open_qa or open_qa.get("id") == data.get("id")
            ):
                self.ephemeral_state.pop("qa_open", None)

    def to_snapshot_payload(self) -> dict[str, Any]:
        self.touch()
        sorted_objs = sorted(self.objects.values(), key=lambda o: int(o.get("z", 0)))
        return {
            "objects": copy.deepcopy(sorted_objs),
            "strokes": copy.deepcopy(list(self.strokes.values())),
            "view": dict(self.view_rect),
            "toolAccess": dict(self.tool_access),
            "rev": self.rev,
            "ephemeral": copy.deepcopy(self.ephemeral_state),
        }

    def add_object(self, obj_data: dict[str, Any], sender_role: str = "trainer") -> tuple[dict[str, Any], int]:
        obj_id = str(obj_data["id"])
        existing = self.objects.get(obj_id)
        if existing is not None:
            # Idempotent: active object already exists; ack without mutating
            self.touch()
            return copy.deepcopy(existing), self.rev

        self.rev += 1
        obj_copy = copy.deepcopy(obj_data)
        obj_copy["rev"] = int(obj_copy.get("rev", 1))
        self.deleted_objects.pop(obj_id, None)
        self.objects[obj_id] = obj_copy
        self.object_last_writer[obj_id] = sender_role

        self._pending.deleted_object_ids.discard(obj_id)
        self._pending.upserted_objects[obj_id] = copy.deepcopy(obj_copy)
        self._sync_meta_to_pending()
        return obj_copy, self.rev

    def update_object(
        self,
        obj_id: str,
        client_rev: int,
        patch: dict[str, Any],
        sender_role: str = "trainer",
        allowed_keys: set[str] | None = None,
    ) -> tuple[dict[str, Any] | None, ErrorCode | None, dict[str, Any] | None, int]:
        """
        Update an object with optimistic concurrency check.
        Accepts when client_rev == current_rev, OR when last write to this object
        came from the same sender and every patch key is in {x, y, w, h, bucketId}.
        """
        self.touch()
        existing = self.objects.get(obj_id)
        if not existing:
            return None, ErrorCode.ERR_INVALID_MESSAGE, None, 0

        if allowed_keys is not None:
            disallowed = set(patch.keys()) - allowed_keys
            if disallowed:
                return None, ErrorCode.ERR_FORBIDDEN, copy.deepcopy(existing), int(existing["rev"])

        current_rev = int(existing["rev"])
        is_same_sender_pos = (
            self.object_last_writer.get(obj_id) == sender_role
            and bool(patch)
            and set(patch.keys()).issubset(DRAG_POSITION_PATCH_KEYS)
        )
        if current_rev != client_rev and not is_same_sender_pos:
            return None, ErrorCode.ERR_STALE_REVISION, copy.deepcopy(existing), current_rev

        bucket_id = patch.get("bucketId")
        if bucket_id is not None and (
            not isinstance(bucket_id, str) or self.objects.get(bucket_id, {}).get("kind") != "bucket"
        ):
            return None, ErrorCode.ERR_STALE_REVISION, copy.deepcopy(existing), current_rev

        self.rev += 1
        new_obj_rev = current_rev + 1
        updated = copy.deepcopy(existing)
        for k, v in patch.items():
            if k not in ("id", "kind", "rev"):
                updated[k] = v
        updated["rev"] = new_obj_rev
        self.objects[obj_id] = updated
        self.object_last_writer[obj_id] = sender_role

        self._pending.upserted_objects[obj_id] = copy.deepcopy(updated)
        self._sync_meta_to_pending()
        return updated, None, None, new_obj_rev

    def delete_items(self, item_ids: list[str]) -> tuple[int, int]:
        """Soft-delete one or more objects or strokes by ID."""
        self.rev += 1
        deleted_count = 0

        for item_id in item_ids:
            if item_id in self.objects:
                obj = self.objects.pop(item_id)
                self.deleted_objects[item_id] = obj
                self.object_last_writer.pop(item_id, None)
                self._pending.upserted_objects.pop(item_id, None)
                self._pending.restored_object_ids.discard(item_id)
                self._pending.deleted_object_ids.add(item_id)
                deleted_count += 1

            if item_id in self.strokes:
                stroke = self.strokes.pop(item_id)
                self.deleted_strokes[item_id] = stroke
                self._pending.restored_stroke_ids.discard(item_id)
                self._pending.soft_deleted_stroke_ids.add(item_id)
                deleted_count += 1

        self._sync_meta_to_pending()
        return deleted_count, self.rev

    def delete_item(self, item_id: str) -> tuple[bool, int]:
        """Delete an object or soft-delete a stroke by ID."""
        count, rev = self.delete_items([item_id])
        return count > 0, rev

    def delete_bucket(self, bucket_id: str) -> list[str] | None:
        """Delete the bucket and its current contents, or replay the previous result."""
        bucket = self.objects.get(bucket_id)
        if bucket is None:
            previous = self.deleted_objects.get(bucket_id, {})
            if previous.get("kind") == "bucket":
                return list(previous.get("_deletedBucketIds", []))
            return None
        if bucket.get("kind") != "bucket":
            return None

        ids = [bucket_id] + [
            obj_id for obj_id, obj in self.objects.items()
            if obj.get("kind") != "bucket" and obj.get("bucketId") == bucket_id
        ]
        self.delete_items(ids)
        self.deleted_objects[bucket_id]["_deletedBucketIds"] = ids
        for obj_id in ids:
            self._pending.upserted_objects[obj_id] = copy.deepcopy(self.deleted_objects[obj_id])
        return ids

    def restore_items(self, item_ids: list[str]) -> tuple[list[str], int]:
        """Un-delete soft-deleted objects or strokes by ID and bump their rev."""
        self.rev += 1
        restored: list[str] = []

        for item_id in item_ids:
            if item_id in self.deleted_objects and item_id not in self.objects:
                obj = self.deleted_objects.pop(item_id)
                obj.pop("_deletedBucketIds", None)
                obj["rev"] = int(obj.get("rev", 1)) + 1
                self.objects[item_id] = obj
                self._pending.deleted_object_ids.discard(item_id)
                self._pending.restored_object_ids.add(item_id)
                self._pending.upserted_objects[item_id] = copy.deepcopy(obj)
                restored.append(item_id)

            if item_id in self.deleted_strokes and item_id not in self.strokes:
                stroke = self.deleted_strokes.pop(item_id)
                self.strokes[item_id] = stroke
                self._pending.soft_deleted_stroke_ids.discard(item_id)
                self._pending.restored_stroke_ids.add(item_id)
                restored.append(item_id)

        self._sync_meta_to_pending()
        return restored, self.rev

    def clear_board(self, scope: str) -> int:
        """Soft-delete strokes, objects, or both and bump room rev."""
        self.rev += 1
        if scope in ("objects", "all"):
            for obj_id in list(self.objects.keys()):
                self.deleted_objects[obj_id] = self.objects.pop(obj_id)
                self.object_last_writer.pop(obj_id, None)
                self._pending.upserted_objects.pop(obj_id, None)
                self._pending.restored_object_ids.discard(obj_id)
                self._pending.deleted_object_ids.add(obj_id)

        if scope in ("strokes", "all"):
            self.cleared_live_stroke_ids.extend(self.live_stroke_ids.values())
            self.live_stroke_ids.clear()
            for stroke_id in list(self.strokes.keys()):
                self.deleted_strokes[stroke_id] = self.strokes.pop(stroke_id)
                self._pending.restored_stroke_ids.discard(stroke_id)
                self._pending.soft_deleted_stroke_ids.add(stroke_id)

        self._sync_meta_to_pending()
        return self.rev

    def edit_strokes(
        self,
        remove_ids: list[str],
        restore_ids: list[str],
        fragments: list[dict[str, Any]],
    ) -> tuple[list[dict[str, Any]], bool]:
        """Validate the whole edit before replacing, undoing, or redoing ink."""
        source_ids = set(remove_ids)
        new_ids = [fragment["id"] for fragment in fragments]
        edit_ids = remove_ids + restore_ids + new_ids
        if not edit_ids or len(set(edit_ids)) != len(edit_ids):
            raise ValueError("Stroke edit IDs must be distinct")
        if any(
            fragment["sourceId"] not in source_ids
            or len(fragment["pts"]) % 2
            or not all(math.isfinite(point) for point in fragment["pts"])
            for fragment in fragments
        ):
            raise ValueError("Invalid stroke fragment")

        if all(stroke_id in self.deleted_strokes for stroke_id in remove_ids) and all(
            stroke_id in self.strokes for stroke_id in restore_ids + new_ids
        ):
            return [], False  # The socket retried an already applied edit.

        if (
            not source_ids.issubset(self.strokes)
            or any(stroke_id not in self.deleted_strokes for stroke_id in restore_ids)
            or any(stroke_id in self.strokes or stroke_id in self.deleted_strokes for stroke_id in new_ids)
            or any(stroke_id in self.objects or stroke_id in self.deleted_objects for stroke_id in edit_ids)
        ):
            raise ValueError("Stroke edit is out of date")

        added: list[dict[str, Any]] = [
            {**self.strokes[fragment["sourceId"]], "id": str(fragment["id"]), "pts": list(fragment["pts"])}
            for fragment in fragments
        ]
        if remove_ids:
            self.delete_items(remove_ids)
        if restore_ids:
            self.restore_items(restore_ids)
        for stroke in added:
            stroke_id = str(stroke["id"])
            self.strokes[stroke_id] = stroke
            self._pending.added_strokes[stroke_id] = copy.deepcopy(stroke)
        return added + [self.strokes[stroke_id] for stroke_id in restore_ids], True

    def commit_stroke(self, stroke_data: dict[str, Any], author: str) -> tuple[dict[str, Any], int]:
        stroke_id = str(stroke_data["id"])
        existing = self.strokes.get(stroke_id)
        if existing is not None:
            # Idempotent: active stroke already exists; ack without mutating
            self.touch()
            return copy.deepcopy(existing), self.rev

        self.rev += 1
        width = float(stroke_data.get("width", 2.0))
        simplified_pts = simplify_stroke_points(list(stroke_data.get("pts", [])), width)

        stroke_record: dict[str, Any] = {
            "id": stroke_id,
            "pts": simplified_pts,
            "color": str(stroke_data.get("color", "#000000")),
            "width": width,
            "author": author,
            "tool": str(stroke_data.get("tool", "pen")),
        }
        if stroke_data.get("anchor") is not None:
            stroke_record["anchor"] = copy.deepcopy(stroke_data["anchor"])
        self.deleted_strokes.pop(stroke_id, None)
        self.strokes[stroke_id] = stroke_record
        self._pending.soft_deleted_stroke_ids.discard(stroke_id)
        self._pending.added_strokes[stroke_id] = copy.deepcopy(stroke_record)
        self._sync_meta_to_pending()
        return stroke_record, self.rev

    def update_view(self, view_data: dict[str, Any]) -> dict[str, Any]:
        new_view: dict[str, Any] = {
            "cx": float(view_data["cx"]),
            "cy": float(view_data["cy"]),
            "w": float(view_data["w"]),
            "h": float(view_data["h"]),
        }
        if "vc" in view_data and view_data["vc"] is not None:
            new_view["vc"] = int(view_data["vc"])
        self.view_rect = new_view
        self._sync_meta_to_pending()
        return dict(self.view_rect)

    def update_tool_access(self, access_data: dict[str, Any]) -> dict[str, bool]:
        self.tool_access = {
            "select": bool(access_data.get("select", True)),
            "drag": bool(access_data.get("drag", True)),
            "draw": bool(access_data.get("draw", True)),
            "view": bool(access_data.get("view", True)),
        }
        self._sync_meta_to_pending()
        return dict(self.tool_access)

    def has_pending(self) -> bool:
        return self._dirty

    def pop_pending(self) -> PendingChanges | None:
        if not self._dirty:
            return None
        snapshot = self._pending
        self._pending = PendingChanges(
            room_rev=self.rev,
            view_rect=dict(self.view_rect),
            tool_access=dict(self.tool_access),
            status=self.status,
            admission_state=self.admission_state,
            learner_id=self.learner_id,
            learner_display_name=self.learner_display_name,
        )
        self._dirty = False
        return snapshot

    def requeue_pending(self, failed: PendingChanges) -> None:
        """Merge a failed flush back into _pending without dropping newer mutations."""
        self._pending.dirty_room_meta = self._pending.dirty_room_meta or failed.dirty_room_meta
        for obj_id in failed.upserted_objects.keys() | failed.deleted_object_ids | failed.restored_object_ids:
            active_obj = self.objects.get(obj_id)
            obj = active_obj or self.deleted_objects.get(obj_id)
            if obj is None:
                continue
            self._pending.upserted_objects[obj_id] = copy.deepcopy(obj)
            self._pending.restored_object_ids.discard(obj_id)
            if active_obj:
                self._pending.deleted_object_ids.discard(obj_id)
            else:
                self._pending.deleted_object_ids.add(obj_id)
        for stroke_id in failed.added_strokes.keys() | failed.soft_deleted_stroke_ids | failed.restored_stroke_ids:
            active = self.strokes.get(stroke_id)
            stroke = active or self.deleted_strokes.get(stroke_id)
            if stroke is None:
                continue
            self._pending.added_strokes[stroke_id] = copy.deepcopy(stroke)
            self._pending.restored_stroke_ids.discard(stroke_id)
            if active:
                self._pending.soft_deleted_stroke_ids.discard(stroke_id)
            else:
                self._pending.soft_deleted_stroke_ids.add(stroke_id)
        self._dirty = True


class SessionConnection:
    """Single-writer-task WebSocket connection backed by a bounded queue."""

    def __init__(self, websocket: WebSocket, room_id: str, role: str, sub: str):
        self.websocket = websocket
        self.room_id = room_id
        self.role = role
        self.sub = sub
        self.connected_at = time.time()
        self.cursor_times: deque[float] = deque()
        self.signal_times: dict[str, float] = {}
        self.closed = False
        self._loop: asyncio.AbstractEventLoop | None = None

        self._send_queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(
            maxsize=WRITER_QUEUE_MAXSIZE
        )
        self._writer_task: asyncio.Task[None] | None = None

        # Rate-limiting state
        self._msg_count = 0
        self._window_start = time.monotonic()
        self._last_rate_err_at = -10.0

    def start_writer(self) -> None:
        if self._writer_task is None or self._writer_task.done():
            loop = asyncio.get_running_loop()
            self._loop = loop
            self._writer_task = loop.create_task(self._writer_loop())

    def _enqueue_sentinel_sync(self) -> None:
        if self._writer_task and not self._writer_task.done():
            try:
                self._send_queue.put_nowait(None)
            except asyncio.QueueFull:
                self._writer_task.cancel()

    async def stop_writer(self) -> None:
        self.closed = True
        if self._writer_task and not self._writer_task.done():
            try:
                current_loop = asyncio.get_running_loop()
            except RuntimeError:
                current_loop = None

            if self._loop is not None and current_loop is not self._loop and not self._loop.is_closed():
                self._loop.call_soon_threadsafe(self._enqueue_sentinel_sync)
                return

            self._enqueue_sentinel_sync()
            try:
                await self._writer_task
            except asyncio.CancelledError:
                pass
            self._writer_task = None

    async def _writer_loop(self) -> None:
        try:
            while True:
                msg = await self._send_queue.get()
                if msg is None:
                    break
                await self.websocket.send_json(msg)
        except (RuntimeError, WebSocketDisconnect, OSError, asyncio.CancelledError) as exc:
            v2_log(logger, logging.DEBUG, self.room_id, self.role, "Writer loop exiting: %s", exc)
        except Exception as exc:  # noqa: BLE001
            v2_log(logger, logging.WARNING, self.room_id, self.role, "Writer send failed: %s", exc)
        finally:
            self.closed = True
            try:
                await self.websocket.close(code=1001, reason="Write failed")
            except (RuntimeError, WebSocketDisconnect, OSError):
                pass

    def _drop_live_only_from_queue(self) -> bool:
        """Evict at least one live-only message from the bounded queue to make room."""
        raw_deque = getattr(self._send_queue, "_queue", None)
        if raw_deque is None:
            return False
        kept = []
        dropped = False
        while raw_deque:
            item = raw_deque.popleft()
            if not dropped and isinstance(item, dict) and item.get("type") in LIVE_ONLY_MESSAGE_TYPES:
                dropped = True
                continue
            kept.append(item)
        raw_deque.extend(kept)
        return dropped

    def _enqueue_nowait_sync(self, message: dict[str, Any]) -> None:
        if self.closed:
            return
        try:
            self._send_queue.put_nowait(message)
        except asyncio.QueueFull:
            msg_type = message.get("type", "")
            if msg_type in LIVE_ONLY_MESSAGE_TYPES:
                return
            if self._drop_live_only_from_queue():
                try:
                    self._send_queue.put_nowait(message)
                    return
                except asyncio.QueueFull:
                    pass
            v2_log(logger, logging.WARNING, self.room_id, self.role, "Send queue overflow on stored message; closing 4413")
            self.closed = True
            if self._loop and not self._loop.is_closed():
                self._loop.create_task(self.websocket.close(code=4413, reason="Send queue overflow"))

    async def send_json(self, message: dict[str, Any]) -> bool:
        """Enqueue outbound JSON message safely without concurrent send_json calls."""
        if self.closed:
            return False

        if self._writer_task is None or self._writer_task.done():
            await self.websocket.send_json(message)
            return True

        try:
            current_loop = asyncio.get_running_loop()
        except RuntimeError:
            current_loop = None

        if self._loop is not None and current_loop is not self._loop:
            if self._loop.is_closed():
                return False
            self._loop.call_soon_threadsafe(self._enqueue_nowait_sync, message)
            return True

        try:
            self._send_queue.put_nowait(message)
            return True
        except asyncio.QueueFull:
            msg_type = message.get("type", "")
            if msg_type in LIVE_ONLY_MESSAGE_TYPES:
                return False

            if self._drop_live_only_from_queue():
                try:
                    self._send_queue.put_nowait(message)
                    return True
                except asyncio.QueueFull:
                    pass

            v2_log(logger, logging.WARNING, self.room_id, self.role, "Send queue overflow on stored message; closing 4413")
            self.closed = True
            try:
                await self.websocket.close(code=4413, reason="Send queue overflow")
            except (RuntimeError, WebSocketDisconnect, OSError):
                pass
            return False

    def check_rate_limit(self) -> tuple[bool, bool]:
        """
        Check rate limit for incoming message.
        Returns (is_allowed, should_send_error).
        ERR_RATE_LIMITED is emitted at most once per second.
        """
        now = time.monotonic()
        if now - self._window_start >= RATE_LIMIT_WINDOW_SECONDS:
            self._window_start = now
            self._msg_count = 0
        self._msg_count += 1
        if self._msg_count <= RATE_LIMIT_MAX_MESSAGES:
            return True, False

        if now - self._last_rate_err_at >= 1.0:
            self._last_rate_err_at = now
            return False, True
        return False, False


class RoomConnectionManager:
    """Manages active WebSocket connections and write-behind room states."""

    def __init__(self) -> None:
        self._rooms: dict[str, dict[str, SessionConnection]] = {}
        self._room_states: dict[str, InMemoryRoomState] = {}
        self._lock = asyncio.Lock()
        self._flush_task: asyncio.Task[None] | None = None
        self._stopping = False

    async def get_or_load_room(self, room_id: str) -> InMemoryRoomState | None:
        """Return cached room state or lazily load from database on first touch."""
        state = self._room_states.get(room_id)
        if state is not None:
            state.touch()
            return state
        loaded = await persistence.load_room_from_db(room_id)
        if not loaded:
            return None
        state = self._room_states.get(room_id)
        if state is None:
            state = InMemoryRoomState(loaded)
            self._room_states[room_id] = state
        return state

    def cache_new_room(self, room_id: str, join_code: str) -> InMemoryRoomState:
        """Register a newly created room in memory."""
        data = LoadedRoomData(
            room_id=room_id,
            join_code=join_code,
            status="active",
            admission_state="waiting",
            learner_id=None,
            learner_display_name=None,
            created_at_ts=time.time(),
            rev=0,
            view_rect=dict(DEFAULT_VIEW),
            tool_access=dict(DEFAULT_TOOL_ACCESS),
            objects={},
            strokes={},
        )
        state = InMemoryRoomState(data)
        self._room_states[room_id] = state
        return state

    def clear_room_cache(self, room_id: str | None = None) -> None:
        """Evict room(s) from in-memory cache."""
        if room_id is None:
            self._room_states.clear()
        else:
            self._room_states.pop(room_id, None)

    async def flush_room(self, room_id: str, force: bool = False) -> bool:
        """
        Flush buffered changes for a single room in one DB transaction.
        On failure, keeps queued writes and schedules exponential backoff (1s..30s).
        Returns True if flushed or nothing pending, False on DB error.
        """
        state = self._room_states.get(room_id)
        if not state:
            return True
        if not force and time.monotonic() < state.next_flush_at:
            return False
        pending = state.pop_pending()
        if pending is None:
            return True
        try:
            await persistence.flush_room_changes(room_id, pending)
            state.retry_backoff = 0.0
            state.next_flush_at = 0.0
            return True
        except asyncio.CancelledError:
            state.requeue_pending(pending)
            raise
        except Exception as exc:  # noqa: BLE001
            state.requeue_pending(pending)
            state.retry_backoff = 1.0 if state.retry_backoff == 0.0 else min(30.0, state.retry_backoff * 2.0)
            state.next_flush_at = time.monotonic() + state.retry_backoff
            v2_log(
                logger,
                logging.ERROR,
                room_id,
                "system",
                "Write-behind flush failed (retry in %.1fs): %s",
                state.retry_backoff,
                exc,
            )
            return False

    def evict_idle_rooms(self) -> int:
        """Evict flushed rooms with no sockets that are ended or idle >= ROOM_IDLE_EVICT_SECONDS."""
        now = time.monotonic()
        evicted = 0
        for room_id in list(self._room_states.keys()):
            if self._rooms.get(room_id):
                continue
            state = self._room_states.get(room_id)
            if not state or state.has_pending():
                continue
            idle_sec = now - state.last_activity_at
            if state.status == "ended" or idle_sec >= settings.ROOM_IDLE_EVICT_SECONDS:
                self._room_states.pop(room_id, None)
                evicted += 1
                v2_log(logger, logging.INFO, room_id, "system", "Evicted idle room from memory")
        return evicted

    async def flush_all(self, force: bool = False) -> None:
        """Flush all dirty rooms and evict idle/ended rooms."""
        for room_id in list(self._room_states.keys()):
            await self.flush_room(room_id, force=force)
        self.evict_idle_rooms()

    async def _flush_loop(self) -> None:
        while not self._stopping:
            await asyncio.sleep(settings.WRITE_BEHIND_FLUSH_INTERVAL)
            await self.flush_all()

    def ensure_flush_loop(self) -> None:
        self._stopping = False
        if self._flush_task is None or self._flush_task.done():
            try:
                loop = asyncio.get_running_loop()
                self._flush_task = loop.create_task(self._flush_loop())
            except RuntimeError:
                pass

    async def stop_and_flush(self) -> None:
        self._stopping = True
        if self._flush_task and not self._flush_task.done():
            self._flush_task.cancel()
            try:
                await self._flush_task
            except asyncio.CancelledError:
                pass
            self._flush_task = None
        await self.flush_all(force=True)

    async def connect(
        self, websocket: WebSocket, room_id: str, role: str, sub: str
    ) -> SessionConnection | None:
        """
        Register a connection.
        - If existing connection for role has matching sub: close old with 4409.
        - If existing connection for role has different sub: close NEW with 4403 and return None.
        """
        self.ensure_flush_loop()
        async with self._lock:
            if room_id not in self._rooms:
                self._rooms[room_id] = {}

            existing = self._rooms[room_id].get(role)
            if existing and not existing.closed:
                if existing.sub != sub:
                    v2_log(logger, logging.WARNING, room_id, role, "Different sub attempted to occupy slot; refusing 4403")
                    try:
                        await websocket.close(code=4403, reason="Slot occupied by different participant")
                    except (RuntimeError, WebSocketDisconnect, OSError):
                        pass
                    return None
                await self._close_conn_safely(existing, 4409, "Replaced by new connection")
                await existing.stop_writer()

            conn = SessionConnection(websocket, room_id, role, sub)
            conn.start_writer()
            self._rooms[room_id][role] = conn
            v2_log(logger, logging.INFO, room_id, role, "Connected (room_size=%d)", len(self._rooms[room_id]))
            return conn

    async def disconnect(
        self, room_id: str, role: str, conn: SessionConnection | None = None, *, left: bool = False,
    ) -> None:
        """Remove connection and stop its writer task."""
        target: SessionConnection | None = None
        async with self._lock:
            if room_id in self._rooms:
                current = self._rooms[room_id].get(role)
                if conn is None or current is conn:
                    target = self._rooms[room_id].pop(role, None)
                    if not self._rooms[room_id]:
                        self._rooms.pop(room_id, None)
                    v2_log(logger, logging.INFO, room_id, role, "Disconnected")
        if target is not None:
            await target.stop_writer()
            if self.get_conn(room_id, role) is None:
                payload: dict[str, Any] = {"role": role, "state": PeerState.disconnected.value}
                state = self._room_states.get(room_id)
                if role == "learner" and state and state.status == "active" and state.admission_state != "rejected":
                    payload["displayName"] = state.learner_display_name or "Learner"
                    if left:
                        payload["left"] = True
                await self.send_to_peer(room_id, role, {
                    "v": 1, "type": "peer", "ts": int(time.time() * 1000),
                    "payload": payload,
                })

    def get_conn(self, room_id: str, role: str) -> SessionConnection | None:
        return self._rooms.get(room_id, {}).get(role)

    def get_peer(self, room_id: str, role: str) -> SessionConnection | None:
        peer_role = "learner" if role == "trainer" else "trainer"
        return self._rooms.get(room_id, {}).get(peer_role)

    def get_peer_state(self, room_id: str, role: str) -> PeerState:
        peer = self.get_peer(room_id, role)
        if peer and not peer.closed:
            return PeerState.connected
        return PeerState.disconnected

    async def send_to_peer(self, room_id: str, sender_role: str, message: dict[str, Any]) -> bool:
        peer = self.get_peer(room_id, sender_role)
        if peer and not peer.closed:
            return await peer.send_json(message)
        return False

    def _close_sync(self, conn: SessionConnection, code: int, reason: str) -> None:
        if conn._loop and not conn._loop.is_closed():
            conn._loop.create_task(conn.websocket.close(code=code, reason=reason))

    async def _close_conn_safely(self, conn: SessionConnection, code: int, reason: str) -> None:
        try:
            current_loop = asyncio.get_running_loop()
        except RuntimeError:
            current_loop = None

        if conn._loop is not None and current_loop is not conn._loop and not conn._loop.is_closed():
            conn._loop.call_soon_threadsafe(self._close_sync, conn, code, reason)
            return

        try:
            await conn.websocket.close(code=code, reason=reason)
        except (RuntimeError, WebSocketDisconnect, OSError) as exc:
            v2_log(logger, logging.DEBUG, conn.room_id, conn.role, "Close socket ignored: %s", exc)

    async def close_role_socket(self, room_id: str, role: str, code: int, reason: str) -> None:
        conn = self.get_conn(room_id, role)
        if conn:
            await self._close_conn_safely(conn, code, reason)
            await self.disconnect(room_id, role, conn)

    async def close_all_sockets(self, room_id: str, code: int, reason: str) -> None:
        room = self._rooms.get(room_id, {})
        for role, conn in list(room.items()):
            await self._close_conn_safely(conn, code, reason)
            await self.disconnect(room_id, role, conn)


manager = RoomConnectionManager()
