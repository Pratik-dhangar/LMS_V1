"""
SQLAlchemy 2 ORM models for Live Session Studio v2.
All tables prefixed with `lss_` to prevent namespace collisions.
"""
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.db.session import Base


class LSSRoom(Base):
    __tablename__ = "lss_rooms"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    session_id: Mapped[str] = mapped_column(String(100), unique=True, nullable=False, index=True)
    trainer_id: Mapped[str] = mapped_column(String(100), nullable=False, default="1", index=True)
    learner_id: Mapped[str | None] = mapped_column(String(100), nullable=True, default="2", index=True)
    join_code: Mapped[str] = mapped_column(String(20), nullable=False, default="000000", index=True)
    learner_display_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    admission_state: Mapped[str] = mapped_column(String(20), nullable=False, default="waiting")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active", index=True)
    peer_state: Mapped[str] = mapped_column(String(30), nullable=False, default="waiting")
    tool_access: Mapped[dict[str, bool]] = mapped_column(
        JSON,
        nullable=False,
        default=lambda: {"select": True, "drag": True, "draw": True, "view": True},
    )
    view_rect: Mapped[dict[str, float]] = mapped_column(
        JSON,
        nullable=False,
        default=lambda: {"cx": 0.0, "cy": 0.0, "w": 1920.0, "h": 1080.0},
    )
    rev: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), onupdate=func.now(), server_default=func.now()
    )

    def __repr__(self) -> str:
        return f"<LSSRoom id={self.id} session_id={self.session_id} status={self.status}>"


class LSSBoardObject(Base):
    __tablename__ = "lss_board_objects"

    room_id: Mapped[str] = mapped_column(String(100), primary_key=True, index=True)
    id: Mapped[str] = mapped_column(String(100), primary_key=True, index=True)
    kind: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    x: Mapped[float] = mapped_column(Float, nullable=False)
    y: Mapped[float] = mapped_column(Float, nullable=False)
    w: Mapped[float] = mapped_column(Float, nullable=False)
    h: Mapped[float] = mapped_column(Float, nullable=False)
    z: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rev: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    bucket_id: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    props: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), onupdate=func.now(), server_default=func.now()
    )

    def __repr__(self) -> str:
        return f"<LSSBoardObject id={self.id} kind={self.kind} rev={self.rev}>"

    def to_dict(self) -> dict[str, Any]:
        """Serialize into Protocol v1 BoardObject structure."""
        data: dict[str, Any] = {
            "id": self.id,
            "kind": self.kind,
            "x": float(self.x),
            "y": float(self.y),
            "w": float(self.w),
            "h": float(self.h),
            "z": int(self.z),
            "rev": int(self.rev),
            "bucketId": self.bucket_id,
        }
        if self.props and isinstance(self.props, dict):
            data.update(self.props)
        return data


class LSSBoardStroke(Base):
    __tablename__ = "lss_board_strokes"

    room_id: Mapped[str] = mapped_column(String(100), primary_key=True, index=True)
    id: Mapped[str] = mapped_column(String(100), primary_key=True, index=True)
    pts: Mapped[list[float]] = mapped_column(JSON, nullable=False)
    color: Mapped[str] = mapped_column(String(50), nullable=False)
    width: Mapped[float] = mapped_column(Float, nullable=False)
    author: Mapped[str] = mapped_column(String(20), nullable=False)
    tool: Mapped[str] = mapped_column(String(20), nullable=False, default="pen", server_default="pen")
    deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())

    def __repr__(self) -> str:
        return f"<LSSBoardStroke id={self.id} author={self.author}>"

    def to_dict(self) -> dict[str, Any]:
        """Serialize into Protocol v1 Stroke structure."""
        return {
            "id": self.id,
            "pts": [float(p) for p in self.pts],
            "color": self.color,
            "width": float(self.width),
            "author": self.author,
            "tool": self.tool,
        }


class LSSAsset(Base):
    __tablename__ = "lss_assets"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    room_id: Mapped[str] = mapped_column(ForeignKey("lss_rooms.session_id"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(8), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    mime: Mapped[str] = mapped_column(String(64), nullable=False)
    size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    thumbnail_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
