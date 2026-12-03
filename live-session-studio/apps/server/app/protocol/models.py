"""
Protocol v1 Pydantic Validation Models for Server
Single source of truth imported from generated.py
"""
from typing import Any, Dict, Union
from pydantic import ValidationError

from app.protocol.generated import (
    AckPayload,
    BoardObject,
    BucketObj,
    ClearPayload,
    Envelope,
    EphemeralPayload,
    ErrorCode,
    ErrorPayload,
    ImageObj,
    MessageType,
    ObjectAddPayload,
    ObjectDeletePayload,
    ObjectUpdatePayload,
    PdfObj,
    PeerPayload,
    PeerState,
    RestorePayload,
    Role,
    SnapshotPayload,
    Stroke,
    StrokeBeginPayload,
    StrokeCommitPayload,
    StrokeEditPayload,
    StrokePointsPayload,
    TextObj,
    ToolAccess,
    ToolAccessPayload,
    VideoObj,
    ViewRect,
    ViewUpdatePayload,
    YoutubeObj,
)

PAYLOAD_TYPE_MAP = {
    MessageType.stroke_begin: StrokeBeginPayload,
    MessageType.stroke_points: StrokePointsPayload,
    MessageType.stroke_commit: StrokeCommitPayload,
    MessageType.stroke_edit: StrokeEditPayload,
    MessageType.object_add: ObjectAddPayload,
    MessageType.object_update: ObjectUpdatePayload,
    MessageType.object_delete: ObjectDeletePayload,
    MessageType.restore: RestorePayload,
    MessageType.clear: ClearPayload,
    MessageType.view_update: ViewUpdatePayload,
    MessageType.tool_access: ToolAccessPayload,
    MessageType.ephemeral: EphemeralPayload,
    MessageType.snapshot: SnapshotPayload,
    MessageType.ack: AckPayload,
    MessageType.error: ErrorPayload,
    MessageType.peer: PeerPayload,
}


def validate_envelope(data: Dict[str, Any]) -> Envelope:
    """Validate incoming payload matches Protocol v1 Envelope structure."""
    return Envelope.model_validate(data)


def validate_typed_message(data: Dict[str, Any]) -> tuple[Envelope, Any]:
    """
    Validate both the envelope and the specific message payload based on its type.
    Returns (envelope, typed_payload).
    """
    envelope = validate_envelope(data)
    payload_cls = PAYLOAD_TYPE_MAP.get(envelope.type)
    if not payload_cls:
        raise ValueError(f"Unknown message type: {envelope.type}")
    
    typed_payload = payload_cls.model_validate(envelope.payload)
    return envelope, typed_payload
