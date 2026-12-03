from io import BytesIO
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from PIL import Image, PngImagePlugin
from starlette.testclient import TestClient

from app.core.config import settings
from app.v2.asset_storage import S3AssetStorage
from main import app


@pytest.fixture
def room_assets(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, 'ASSET_DIR', str(tmp_path))
    monkeypatch.setattr(settings, 'ASSET_STORAGE', 'local')
    with TestClient(app) as client:
        room = client.post('/api/v2/rooms').json()
        path = f"/api/v2/rooms/{room['roomId']}/assets"
        auth = {'Authorization': f"Bearer {room['trainerToken']}"}
        yield client, room, path, auth


def test_image_normalization_thumbnail_range_and_capability_url(room_assets) -> None:
    client, room, path, auth = room_assets
    source = BytesIO()
    metadata = PngImagePlugin.PngInfo()
    metadata.add_text('private', 'example metadata')
    Image.new('RGBA', (5000, 10), (0, 0, 255, 90)).save(source, 'PNG', pnginfo=metadata)
    file = ('picture.png', source.getvalue(), 'image/png')
    assert client.post(path, files={'file': file}).status_code == 401
    learner = client.post(f"/api/v2/rooms/{room['roomId']}/join", json={'joinCode': room['learnerJoinCode']}).json()
    learner_auth = {'Authorization': f"Bearer {learner['learnerToken']}"}
    assert client.post(path, files={'file': file}, headers=learner_auth).status_code == 403
    assert client.get(path, headers=learner_auth).status_code == 403
    response = client.post(path, files={'file': file}, headers=auth)
    assert response.status_code == 201
    asset = response.json()
    assert client.get(path, headers=auth).json() == {'assets': [asset]}
    full = client.get(asset['url'])
    assert full.status_code == 200
    assert full.headers['content-disposition'].startswith('inline;')
    assert full.headers['x-content-type-options'] == 'nosniff'
    assert 'immutable' in full.headers['cache-control']
    with Image.open(BytesIO(full.content)) as image:
        assert image.width == 4096 and 'private' not in image.info
        assert image.getpixel((0, 0))[3] == 90
    with Image.open(BytesIO(client.get(asset['thumbnailUrl']).content)) as thumb:
        assert thumb.width == 400
    part = client.get(asset['url'], headers={'Range': 'bytes=3-16'})
    assert part.status_code == 206
    assert part.headers['content-range'] == f"bytes 3-16/{len(full.content)}"
    assert part.content == full.content[3:17]
    assert client.get(asset['url'], headers={'Range': 'bytes=-3'}).content == full.content[-3:]
    assert client.get(asset['url'], headers={'Range': 'bytes=999999-'}).status_code == 416
    assert client.get(asset['url'], headers={'Range': 'bytes=0-2,4-6'}).status_code == 416


def test_upload_type_limits_and_per_room_cap(room_assets, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _, path, auth = room_assets
    monkeypatch.setattr(settings, 'ASSET_PDF_MB', 1)
    monkeypatch.setattr(settings, 'ASSET_ROOM_MB', 1)
    for file in [('pretend.png', b'GIF89a', 'image/png'), ('unsafe.svg', b'<svg/>', 'image/svg+xml')]:
        assert client.post(path, files={'file': file}, headers=auth).status_code == 415
    pdf = ('large.pdf', b'%PDF-1.4\n' + b'0' * (1024 * 1024), 'application/pdf')
    assert client.post(path, files={'file': pdf}, headers=auth).status_code == 413
    medium = ('room.pdf', b'%PDF-1.4\n' + b'0' * 610_000, 'application/pdf')
    assert client.post(path, files={'file': medium}, headers=auth).status_code == 201
    capped = client.post(path, files={'file': medium}, headers=auth)
    assert capped.status_code == 413 and 'storage limit' in capped.json()['detail']
    assert len(client.get(path, headers=auth).json()['assets']) == 1
    monkeypatch.setattr(settings, 'ASSET_UPLOADS_PER_MINUTE', 2)
    assert client.post(path, files={'file': medium}, headers=auth).status_code == 429


def test_s3_storage_preserves_streaming_interface(tmp_path: Path) -> None:
    source = tmp_path / 'data'
    source.write_bytes(b'fixture')
    client = MagicMock()
    body = MagicMock()
    body.iter_chunks.return_value = iter([b'abc', b'xyz'])
    client.get_object.return_value = {'Body': body}
    storage = S3AssetStorage(client, 'fixture-bucket')
    storage.save('key', source, 'application/pdf')
    assert client.upload_fileobj.call_args.kwargs == {'ExtraArgs': {'ContentType': 'application/pdf'}}
    assert b''.join(storage.stream('key', 0, 5)) == b'abcxyz'
    client.get_object.assert_called_once_with(Bucket='fixture-bucket', Key='key', Range='bytes=0-5')
    body.close.assert_called_once()
    storage.delete('key')
    client.delete_object.assert_called_once_with(Bucket='fixture-bucket', Key='key')
