"""
SQLAlchemy ORM models for Live Session Studio v2.
All tables prefixed with `lss_` to prevent namespace collisions.
"""
from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Float, DateTime, JSON
from sqlalchemy.sql import func
from app.db.session import Base


class LSSRoom(Base):
    __tablename__ = "lss_rooms"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(String(100), unique=True, nullable=False, index=True)
    trainer_id = Column(String(100), nullable=False, default="1", index=True)
    learner_id = Column(String(100), nullable=True, default="2", index=True)
    status = Column(String(20), nullable=False, default="active", index=True)
    peer_state = Column(String(30), nullable=False, default="waiting")
    tool_access = Column(
        JSON,
        nullable=False,
        default=lambda: {"select": True, "drag": True, "draw": True, "view": True},
    )
    view_rect = Column(
        JSON,
        nullable=False,
        default=lambda: {"cx": 0.0, "cy": 0.0, "w": 1920.0, "h": 1080.0},
    )
    rev = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())

    def __repr__(self):
        return f"<LSSRoom id={self.id} session_id={self.session_id} status={self.status}>"


class LSSBoardObject(Base):
    __tablename__ = "lss_board_objects"

    id = Column(String(100), primary_key=True, index=True)
    session_id = Column(String(100), nullable=False, index=True)
    kind = Column(String(30), nullable=False, index=True)
    x = Column(Float, nullable=False)
    y = Column(Float, nullable=False)
    w = Column(Float, nullable=False)
    h = Column(Float, nullable=False)
    z = Column(Integer, nullable=False, default=0)
    rev = Column(Integer, nullable=False, default=1)
    bucket_id = Column(String(100), nullable=True, index=True)
    props = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())

    def __repr__(self):
        return f"<LSSBoardObject id={self.id} kind={self.kind} rev={self.rev}>"

    def to_dict(self):
        """Serialize into Protocol v1 BoardObject structure."""
        data = {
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

    id = Column(String(100), primary_key=True, index=True)
    session_id = Column(String(100), nullable=False, index=True)
    pts = Column(JSON, nullable=False)  # flat [x0, y0, x1, y1, ...]
    color = Column(String(50), nullable=False)
    width = Column(Float, nullable=False)
    author = Column(String(20), nullable=False)  # "trainer" | "learner"
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    def __repr__(self):
        return f"<LSSBoardStroke id={self.id} author={self.author}>"

    def to_dict(self):
        """Serialize into Protocol v1 Stroke structure."""
        return {
            "id": self.id,
            "pts": [float(p) for p in self.pts],
            "color": self.color,
            "width": float(self.width),
            "author": self.author,
        }
