"""
Standalone Live Session Studio - Settings
"""
import json
import logging
import os
import secrets
from typing import List, Literal, Optional
from pydantic import field_validator
from pydantic_settings import BaseSettings

logger = logging.getLogger(__name__)

KNOWN_WEAK_SECRETS = {
    "",
    "changeme",
    "secret",
    "dev-secret",
    "default",
    "password",
    "your-secret-key",
    "jwt-secret",
    "turn-secret",
}


class Settings(BaseSettings):
    APP_ENV: str = "development"  # development | production

    # Database - standalone independent DB
    DATABASE_URL: Optional[str] = None
    DB_USER: str = "lss_user"
    DB_PASSWORD: str = "lss_pass"
    DB_HOST: str = "127.0.0.1"
    DB_PORT: int = 5432
    DB_NAME: str = "live_session_studio"

    # Security - generate a local secret; never reuse LMS key
    SECRET_KEY: str = ""
    JWT_SECRET: str = ""
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440  # 24 hours for demo
    ALGORITHM: str = "HS256"

    # CORS
    BACKEND_CORS_ORIGINS: List[str] = ["http://localhost:5174", "http://127.0.0.1:5174"]

    @field_validator("BACKEND_CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors(cls, v):
        if isinstance(v, str):
            v = v.strip()
            if v.startswith("["):
                return json.loads(v)
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    # Storage paths (relative to backend root)
    UPLOADS_DIR: str = "uploads"
    RECORDINGS_DIR: str = "uploads/recordings"
    ASSET_DIR: str = "studio-assets"
    ASSET_STORAGE: Literal["local", "s3"] = "local"
    ASSET_IMAGE_MB: int = 20
    ASSET_PDF_MB: int = 30
    ASSET_VIDEO_MB: int = 150
    ASSET_ROOM_MB: int = 500
    ASSET_UPLOADS_PER_MINUTE: int = 18
    ASSET_S3_BUCKET: str = ""
    ASSET_S3_ENDPOINT: str = ""
    ASSET_S3_REGION: str = "us-east-1"

    # FFmpeg
    FFMPEG_PATH: str = "ffmpeg"

    # Signed URL secret for file access (separate from JWT)
    FILE_SIGNING_SECRET: str = ""

    # ICE servers (JSON array of RTCIceServer dicts)
    ICE_SERVERS_JSON: str = '[{"urls": ["stun:stun.l.google.com:19302"]}]'

    @property
    def DATABASE_URI(self) -> str:
        if self.DATABASE_URL:
            url = self.DATABASE_URL
            if url.startswith("postgresql://") and "asyncpg" not in url:
                url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
            return url
        pw = self.DB_PASSWORD
        return f"postgresql+asyncpg://{self.DB_USER}:{pw}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}"

    @property
    def ICE_SERVERS(self) -> list:
        try:
            return json.loads(self.ICE_SERVERS_JSON)
        except Exception:
            return [{"urls": ["stun:stun.l.google.com:19302"]}]

    # Legacy WebSocket endpoints flag (default false)
    ENABLE_LEGACY_WS: bool = False
    ENABLE_DEV_AUTH: bool = False

    # TURN REST credentials
    TURN_URLS: str = ""
    TURN_SECRET: str = ""
    TURN_TTL_SECONDS: int = 3600

    # WebSocket heartbeat & write-behind flush settings
    WS_HEARTBEAT_INTERVAL: float = 20.0
    WS_HEARTBEAT_TIMEOUT: float = 10.0
    WRITE_BEHIND_FLUSH_INTERVAL: float = 1.0
    ROOM_IDLE_EVICT_SECONDS: float = 600.0

    class Config:
        env_file = ".env"
        case_sensitive = True
        extra = "ignore"


def validate_and_init_secrets(cfg: Settings) -> None:
    """
    Validate secrets in production mode; auto-generate ephemeral secrets in dev mode.
    Raises ValueError if APP_ENV=production and JWT_SECRET or TURN_SECRET are missing/weak/short.
    """
    is_prod = cfg.APP_ENV.strip().lower() == "production"

    if not cfg.JWT_SECRET and cfg.SECRET_KEY:
        logger.warning("SECRET_KEY is deprecated; please migrate to JWT_SECRET.")
        cfg.JWT_SECRET = cfg.SECRET_KEY

    if is_prod:
        jwt_val = cfg.JWT_SECRET.strip()
        if not jwt_val or jwt_val.lower() in KNOWN_WEAK_SECRETS or len(jwt_val) < 32:
            raise ValueError(
                "APP_ENV=production requires JWT_SECRET to be at least 32 characters and not a default value."
            )
        if cfg.TURN_URLS.strip():
            turn_val = cfg.TURN_SECRET.strip()
            if not turn_val or turn_val.lower() in KNOWN_WEAK_SECRETS or len(turn_val) < 32:
                raise ValueError(
                    "APP_ENV=production with TURN_URLS set requires TURN_SECRET >= 32 characters and not a default value."
                )
        if not cfg.SECRET_KEY:
            cfg.SECRET_KEY = cfg.JWT_SECRET
        if not cfg.FILE_SIGNING_SECRET:
            cfg.FILE_SIGNING_SECRET = secrets.token_hex(32)
    else:
        if not cfg.JWT_SECRET:
            cfg.JWT_SECRET = secrets.token_hex(32)
        if not cfg.SECRET_KEY:
            cfg.SECRET_KEY = cfg.JWT_SECRET
        if not cfg.FILE_SIGNING_SECRET:
            cfg.FILE_SIGNING_SECRET = secrets.token_hex(32)


settings = Settings()
validate_and_init_secrets(settings)
