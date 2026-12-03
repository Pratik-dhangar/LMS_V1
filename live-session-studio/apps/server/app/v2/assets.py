"""Room asset upload, listing, and capability-based media delivery."""

import logging
import re
import secrets
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, File, Header, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from PIL import Image, ImageOps, ImageSequence, UnidentifiedImageError
from sqlalchemy import func, select

from app.core.config import settings
from app.db.session import AsyncSessionLocal
from app.v2.asset_storage import CHUNK_SIZE, asset_storage
from app.v2.models import LSSAsset, LSSRoom
from app.v2.routes import _require_auth
from app.v2.state import manager

router = APIRouter(prefix="/api/v2", tags=["assets"])
logger = logging.getLogger(__name__)
MIB = 1024 * 1024
UPLOAD_TYPES = {
    ".png": ("image", "image/png", "PNG"),
    ".jpg": ("image", "image/jpeg", "JPEG"),
    ".jpeg": ("image", "image/jpeg", "JPEG"),
    ".webp": ("image", "image/webp", "WEBP"),
    ".gif": ("image", "image/gif", "GIF"),
    ".pdf": ("pdf", "application/pdf", "PDF"),
    ".mp4": ("video", "video/mp4", "MP4"),
    ".webm": ("video", "video/webm", "WEBM"),
}
_upload_attempts: dict[str, list[float]] = {}


def _magic_matches(data: bytes, fmt: str) -> bool:
    if fmt == "WEBP":
        return data.startswith(b"RIFF") and data[8:12] == b"WEBP"
    if fmt == "MP4":
        return data[4:8] == b"ftyp"
    if fmt == "WEBM":
        return data.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in data[:256]
    markers = {"PNG": (b"\x89PNG\r\n\x1a\n",), "JPEG": (b"\xff\xd8\xff",),
               "GIF": (b"GIF87a", b"GIF89a"), "PDF": (b"%PDF-",)}
    return data.startswith(markers[fmt])


def _normalized_images(raw: Path, output: Path, thumb: Path, fmt: str) -> None:
    with Image.open(raw) as image:
        if image.format != fmt:
            raise ValueError("Mismatched image format")
        frame_count = int(getattr(image, "n_frames", 1))
        if frame_count > 300 or image.width * image.height * frame_count > 72_000_000:
            raise ValueError("Image has too many decoded pixels")
        frames: list[Image.Image] = []
        durations: list[int] = []
        for source in ImageSequence.Iterator(image):
            frame = (ImageOps.exif_transpose(source) or source).convert("RGB" if fmt == "JPEG" else "RGBA")
            frame.thumbnail((4096, 4096))
            frame.info.clear()
            frames.append(frame)
            durations.append(max(20, int(source.info.get("duration", 100))))
        first, *rest = frames
        if frame_count > 1 and fmt != "JPEG":
            first.save(output, format=fmt, save_all=True, append_images=rest, duration=durations, loop=0)
        else:
            first.save(output, format=fmt)
        first.thumbnail((400, 400))
        first.save(thumb, format="WEBP", quality=85)


def _check_rate(room_id: str) -> None:
    now = time.monotonic()
    if len(_upload_attempts) > 512:
        for key, values in tuple(_upload_attempts.items()):
            if not values or now - values[-1] >= 60:
                _upload_attempts.pop(key, None)
    attempts = [stamp for stamp in _upload_attempts.get(room_id, []) if now - stamp < 60]
    if len(attempts) >= settings.ASSET_UPLOADS_PER_MINUTE:
        raise HTTPException(429, "Too many uploads. Try again in a minute.")
    _upload_attempts[room_id] = [*attempts, now]


def _asset_json(asset: LSSAsset) -> dict[str, str | int | None]:
    asset_url = f"/api/v2/assets/{asset.id}"
    return {"id": str(asset.id), "kind": asset.kind, "filename": asset.filename, "mime": asset.mime,
            "size": asset.size, "createdAt": asset.created_at.isoformat(), "url": asset_url,
            "thumbnailUrl": f"{asset_url}/thumbnail" if asset.thumbnail_size else None}


@router.post("/rooms/{room_id}/assets", status_code=201)
async def upload_asset(room_id: str, file: Annotated[UploadFile, File()], authorization: str | None = Header(None)) -> dict[str, str | int | None]:
    _require_auth(room_id, authorization=authorization, required_role="trainer")
    room = await manager.get_or_load_room(room_id)
    if not room or room.status != "active":
        raise HTTPException(404, "Active room not found")
    _check_rate(room_id)

    filename = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    upload_type = UPLOAD_TYPES.get(Path(filename).suffix.lower())
    if not upload_type or len(filename) > 255 or any(ord(char) < 32 for char in filename):
        raise HTTPException(415, "Unsupported file type")
    kind, mime, fmt = upload_type
    if file.content_type not in (mime, None, "application/octet-stream"):
        raise HTTPException(415, "File type does not match its extension")
    limit = {"image": settings.ASSET_IMAGE_MB, "pdf": settings.ASSET_PDF_MB, "video": settings.ASSET_VIDEO_MB}[kind] * MIB
    if file.size is not None and file.size > limit:
        raise HTTPException(413, "File is too large")

    with TemporaryDirectory() as directory:
        root = Path(directory)
        raw, output, thumb = root / "source", root / "asset", root / "thumbnail"
        header = await file.read(512)
        if not _magic_matches(header, fmt):
            raise HTTPException(415, "File contents do not match its type")
        await file.seek(0)
        size = await run_in_threadpool(_copy_upload, file, raw, limit)
        thumbnail_size = None
        if kind == "image":
            try:
                await run_in_threadpool(_normalized_images, raw, output, thumb, fmt)
            except (UnidentifiedImageError, Image.DecompressionBombError, ValueError, OSError) as exc:
                raise HTTPException(422, "Image could not be decoded") from exc
            size = output.stat().st_size
            thumbnail_size = thumb.stat().st_size
            if size > limit:
                raise HTTPException(413, "Processed image is too large")
        else:
            output = raw
        asset = LSSAsset(id=UUID(bytes=secrets.token_bytes(16)), room_id=room_id, kind=kind, filename=filename,
                         mime=mime, size=size, thumbnail_size=thumbnail_size)
        await _save_asset(asset, output, thumb)
        return _asset_json(asset)


def _copy_upload(file: UploadFile, target: Path, limit: int) -> int:
    size = 0
    with target.open("wb") as output:
        while chunk := file.file.read(CHUNK_SIZE):
            size += len(chunk)
            if size > limit:
                raise HTTPException(413, "File is too large")
            output.write(chunk)
    return size


async def _save_asset(asset: LSSAsset, output: Path, thumb: Path) -> None:
    storage = asset_storage()
    key = str(asset.id)
    stored: list[str] = []
    async with AsyncSessionLocal() as db:
        try:
            locked_room = await db.scalar(select(LSSRoom).where(LSSRoom.session_id == asset.room_id).with_for_update())
            if not locked_room or locked_room.status != "active":
                raise HTTPException(404, "Active room not found")
            existing = await db.scalar(select(func.coalesce(func.sum(LSSAsset.size + func.coalesce(LSSAsset.thumbnail_size, 0)), 0))
                                       .where(LSSAsset.room_id == asset.room_id))
            if int(existing or 0) + asset.size + (asset.thumbnail_size or 0) > settings.ASSET_ROOM_MB * MIB:
                raise HTTPException(413, "This room has reached its storage limit")
            stored.append(key)
            await run_in_threadpool(storage.save, key, output, asset.mime)
            if asset.thumbnail_size:
                stored.append(f"{key}.thumb")
                await run_in_threadpool(storage.save, stored[-1], thumb, "image/webp")
            db.add(asset)
            await db.flush()
            await db.refresh(asset)
            await db.commit()
        except BaseException:
            for item in stored:
                try:
                    await run_in_threadpool(storage.delete, item)
                except Exception:  # noqa: BLE001 - preserve the upload failure if cleanup fails
                    logger.warning("Failed to roll back asset storage")
            raise


@router.get("/rooms/{room_id}/assets")
async def list_assets(room_id: str, authorization: str | None = Header(None)) -> dict[str, list[dict[str, str | int | None]]]:
    claims = _require_auth(room_id, authorization=authorization)
    room = await manager.get_or_load_room(room_id)
    if not room:
        raise HTTPException(404, "Room not found")
    if claims["role"] == "learner" and (room.admission_state != "admitted" or claims["sub"] != room.learner_id):
        raise HTTPException(403, "Learner is not admitted")
    async with AsyncSessionLocal() as db:
        assets = await db.scalars(select(LSSAsset).where(LSSAsset.room_id == room_id).order_by(LSSAsset.created_at.desc()))
        return {"assets": [_asset_json(asset) for asset in assets]}


def _range(value: str | None, size: int) -> tuple[int, int]:
    if value is None:
        return 0, size - 1
    match = re.fullmatch(r"bytes=(\d{0,19})-(\d{0,19})", value)
    if match:
        left, right = match.groups()
        if left:
            start, end = int(left), min(int(right), size - 1) if right else size - 1
            if start <= end:
                return start, end
        elif right and int(right) > 0:
            return max(0, size - int(right)), size - 1
    raise HTTPException(416, "Requested range is unavailable", headers={"Content-Range": f"bytes */{size}"})


async def _serve_asset(asset_id: UUID, range_header: str | None, thumbnail: bool = False) -> StreamingResponse:
    async with AsyncSessionLocal() as db:
        asset = await db.get(LSSAsset, asset_id)
        if not asset or (thumbnail and not asset.thumbnail_size):
            raise HTTPException(404, "Asset not found")
        size = asset.thumbnail_size if thumbnail else asset.size
        mime = "image/webp" if thumbnail else asset.mime
        name = quote(asset.filename, safe="")
    assert size is not None
    start, end = _range(range_header, size)
    key = f"{asset_id}.thumb" if thumbnail else str(asset_id)
    try:
        chunks = await run_in_threadpool(asset_storage().stream, key, start, end)
    except FileNotFoundError as exc:
        raise HTTPException(404, "Asset not found") from exc
    headers = {"Accept-Ranges": "bytes", "Content-Length": str(end - start + 1), "Cache-Control": "public, max-age=31536000, immutable",
               "X-Content-Type-Options": "nosniff", "Content-Disposition": f"inline; filename*=UTF-8''{name}"}
    if range_header is not None:
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    return StreamingResponse(chunks, status_code=206 if range_header else 200, media_type=mime, headers=headers)


@router.get("/assets/{asset_id}")
async def get_asset(asset_id: UUID, range_header: str | None = Header(None, alias="Range")) -> StreamingResponse:
    return await _serve_asset(asset_id, range_header)


@router.get("/assets/{asset_id}/thumbnail")
async def get_thumbnail(asset_id: UUID) -> StreamingResponse:
    return await _serve_asset(asset_id, None, thumbnail=True)
