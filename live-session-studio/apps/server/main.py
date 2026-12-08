"""
Main FastAPI application for Live Session Studio.
Independent of the LMS runtime.
"""
import os
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Response, status
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.v2.logging_utils import install_redaction_filter

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
install_redaction_filter()
logger = logging.getLogger(__name__)


async def _seed_demo_profiles() -> None:
    """Seed demo profiles idempotently (skip during testing or if DB is offline)."""
    if os.environ.get("TESTING") == "1":
        return

    try:
        from app.db.session import AsyncSessionLocal
        from app.models.demo_profiles import DemoProfile
        from sqlalchemy import select

        seed_profiles = [
            {"id": 1, "role": "trainer", "name": "Trainer Demo"},
            {"id": 2, "role": "learner", "name": "Learner One"},
            {"id": 3, "role": "learner", "name": "Learner Two"},
        ]

        async with AsyncSessionLocal() as db:
            for p in seed_profiles:
                r = await db.execute(select(DemoProfile).where(DemoProfile.id == p["id"]))
                existing = r.scalar_one_or_none()
                if not existing:
                    db.add(DemoProfile(**p))
            await db.commit()
        logger.info("Demo profiles seeded successfully.")
    except Exception as e:
        logger.warning(f"Profile seed skipped (DB may not be migrated yet or offline): {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup: ensure upload dirs exist, seed demo profiles, and manage v2 write-behind flush."""
    from app.v2.state import manager

    Path(settings.UPLOADS_DIR).mkdir(parents=True, exist_ok=True)
    Path(settings.RECORDINGS_DIR).mkdir(parents=True, exist_ok=True)
    Path(settings.UPLOADS_DIR + "/materials").mkdir(parents=True, exist_ok=True)
    Path(settings.UPLOADS_DIR + "/chat").mkdir(parents=True, exist_ok=True)

    await _seed_demo_profiles()
    manager.ensure_flush_loop()
    yield
    await manager.stop_and_flush()
    logger.info("Shutting down Live Session Studio backend.")


app = FastAPI(
    title="Live Session Studio",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.BACKEND_CORS_ORIGINS,
    allow_origin_regex=(
        r"https?://(localhost|127\.0\.0\.1)(:\d+)?"
        if settings.APP_ENV != "production" else None
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount routers
from app.api.endpoints import demo, rooms, materials, uploads, notes, recordings, chat, websocket
from app.v2 import v2_api_router, v2_ws_router
from app.v2.assets import router as asset_router

# v2 Self-contained API and WebSocket routers
app.include_router(v2_api_router)
app.include_router(v2_ws_router)
app.include_router(asset_router)

# Legacy routers
app.include_router(demo.router, prefix="/api/demo", tags=["demo"])
app.include_router(rooms.router, prefix="/api", tags=["rooms"])
app.include_router(materials.router, prefix="/api", tags=["materials"])
app.include_router(uploads.router, prefix="/api", tags=["uploads"])
app.include_router(notes.router, prefix="/api", tags=["notes"])
app.include_router(recordings.router, prefix="/api", tags=["recordings"])
app.include_router(chat.router, prefix="/api", tags=["chat"])

# Guard legacy WebSockets behind ENABLE_LEGACY_WS (default false)
if settings.ENABLE_LEGACY_WS:
    app.include_router(websocket.router, tags=["websocket"])
    logger.info("Legacy WebSockets mounted at /ws/rtc and /ws/whiteboard (ENABLE_LEGACY_WS=True)")
else:
    logger.info("Legacy WebSockets disabled (ENABLE_LEGACY_WS=False). Real-time sessions use /ws/v2/{session_id}")


@app.get("/healthz")
@app.get("/api/health")
async def health():
    return {"status": "ok", "service": "live-session-studio"}


@app.get("/readyz")
async def readyz(response: Response):
    """Readiness probe that verifies database connectivity."""
    from sqlalchemy import text
    from app.db.session import AsyncSessionLocal

    try:
        async with AsyncSessionLocal() as db:
            await db.execute(text("SELECT 1"))
        return {"status": "ready", "database": "ok"}
    except Exception as exc:
        logger.error("Readiness check failed: %s", exc)
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "not_ready", "database": "error"}


# Docker serves the built Vite application on the API's origin.
# Local development continues to use the separate Vite server.
if os.environ.get("WEB_DIST_DIR"):
    from app.web import mount_frontend

    mount_frontend(app, Path(os.environ["WEB_DIST_DIR"]))
