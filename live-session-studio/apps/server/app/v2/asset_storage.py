"""Immutable asset storage for local disks and S3-compatible deployments."""

import shutil
from collections.abc import Iterator
from functools import lru_cache
from pathlib import Path
from typing import Any, Protocol
from uuid import uuid4

from app.core.config import settings

CHUNK_SIZE = 256 * 1024


class AssetStorage(Protocol):
    def save(self, key: str, source: Path, mime: str) -> None: ...
    def delete(self, key: str) -> None: ...
    def stream(self, key: str, start: int, end: int) -> Iterator[bytes]: ...


class LocalAssetStorage:
    def __init__(self, root: Path) -> None:
        self.root = root

    def save(self, key: str, source: Path, mime: str) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        temporary = self.root / f".{uuid4().hex}.tmp"
        try:
            shutil.copyfile(source, temporary)
            temporary.replace(self.root / key)
        finally:
            temporary.unlink(missing_ok=True)

    def delete(self, key: str) -> None:
        (self.root / key).unlink(missing_ok=True)

    def stream(self, key: str, start: int, end: int) -> Iterator[bytes]:
        handle = (self.root / key).open("rb")
        handle.seek(start)

        def consume() -> Iterator[bytes]:
            remaining = end - start + 1
            with handle:
                while remaining > 0:
                    chunk = handle.read(min(CHUNK_SIZE, remaining))
                    if not chunk:
                        break
                    remaining -= len(chunk)
                    yield chunk

        return consume()


class S3AssetStorage:
    def __init__(self, client: Any, bucket: str) -> None:
        self.client = client
        self.bucket = bucket

    def save(self, key: str, source: Path, mime: str) -> None:
        with source.open("rb") as handle:
            self.client.upload_fileobj(handle, self.bucket, key, ExtraArgs={"ContentType": mime})

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=key)

    def stream(self, key: str, start: int, end: int) -> Iterator[bytes]:
        body = self.client.get_object(Bucket=self.bucket, Key=key, Range=f"bytes={start}-{end}")["Body"]

        def consume() -> Iterator[bytes]:
            try:
                yield from body.iter_chunks(chunk_size=CHUNK_SIZE)
            finally:
                body.close()

        return consume()


@lru_cache(maxsize=1)
def s3_storage(bucket: str, endpoint: str, region: str) -> S3AssetStorage:
    import boto3  # type: ignore[import-untyped]

    if not bucket:
        raise RuntimeError("ASSET_S3_BUCKET is required for S3 asset storage")
    client = boto3.client("s3", endpoint_url=endpoint or None, region_name=region)
    return S3AssetStorage(client, bucket)


def asset_storage() -> AssetStorage:
    if settings.ASSET_STORAGE == "s3":
        return s3_storage(settings.ASSET_S3_BUCKET, settings.ASSET_S3_ENDPOINT, settings.ASSET_S3_REGION)
    return LocalAssetStorage(Path(settings.ASSET_DIR))
