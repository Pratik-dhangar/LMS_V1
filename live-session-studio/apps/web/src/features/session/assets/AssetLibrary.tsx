import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { FileText, Film, Upload } from 'lucide-react';
import type { BoardObject } from '@live-session-studio/protocol';
import { Button, Pill } from '../../../ui/primitives';
import { sendObjectAdd } from '../../board/boardActions';
import { screenToWorld, toView, type Point } from '../../board/camera';
import type { SessionRuntime } from '../RoomPages';
import { assetUrl, listAssets, uploadAsset, type Asset } from './assetApi';
import { assetCopy as copy } from './assetStrings';
import './assets.css';

type NewBoardObject = Pick<Extract<BoardObject, { kind: 'image' }>, 'kind' | 'src' | 'title' | 'framed'>
  | Pick<Extract<BoardObject, { kind: 'pdf' }>, 'kind' | 'src' | 'page' | 'currentPage'>
  | Pick<Extract<BoardObject, { kind: 'video' }>, 'kind' | 'src'>
  | Pick<Extract<BoardObject, { kind: 'youtube' }>, 'kind' | 'youtubeId'>;

function boardCenter(rt: SessionRuntime): Point {
  const { camera, viewport } = rt.boardStore.getState();
  const { cx, cy } = toView(camera, viewport.width, viewport.height);
  return { x: cx, y: cy };
}

function place(rt: SessionRuntime, object: NewBoardObject, width: number, height: number, { x, y } = boardCenter(rt)) {
  const board = rt.boardStore.getState();
  const next: BoardObject = { ...object, id: crypto.randomUUID(), x: x - width / 2, y: y - height / 2,
    w: width, h: height, z: board.objects.reduce((z, item) => Math.max(z, item.z), 0) + 1, rev: 1 };
  sendObjectAdd(rt.boardStore, next, rt.send);
}

async function inspectImage(src: string, mime: string) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;
  await image.decode();
  let framed = true;
  if (mime === 'image/png' || mime === 'image/webp') {
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(128, image.naturalWidth);
    canvas.height = Math.min(128, image.naturalHeight);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      framed = !pixels.some((value, index) => index % 4 === 3 && value < 255);
    }
  }
  const scale = Math.min(360 / image.naturalWidth, 280 / image.naturalHeight);
  return { framed, width: Math.max(32, image.naturalWidth * scale), height: Math.max(32, image.naturalHeight * scale) };
}

function AssetCard({ asset, onPlace, rt }: { asset: Asset; onPlace: (point?: Point) => void; rt: SessionRuntime }) {
  const pointerStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    suppressClick.current = false;
    pointerStart.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const finish = (event: PointerEvent<HTMLButtonElement>) => {
    const pointer = pointerStart.current;
    pointerStart.current = null;
    if (!pointer || pointer.id !== event.pointerId || Math.hypot(pointer.x - event.clientX, pointer.y - event.clientY) < 8) return;
    suppressClick.current = true;
    const at = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-testid="session-board"]');
    if (!at) return;
    const rect = at.getBoundingClientRect();
    const board = rt.boardStore.getState();
    onPlace(screenToWorld(board.camera, event.clientX - rect.left - 1, event.clientY - rect.top - 1));
  };
  return <Button className="library-asset" aria-label={asset.filename} title={asset.filename} onPointerDown={start} onPointerUp={finish}
    onPointerCancel={() => { pointerStart.current = null; }} onClick={(event) => {
      if (!suppressClick.current || event.detail === 0) onPlace();
      suppressClick.current = false;
    }}>
    {asset.thumbnailUrl ? <img src={assetUrl(asset.thumbnailUrl)} alt="" loading="lazy" draggable={false} />
      : asset.kind === 'pdf' ? <FileText aria-hidden /> : <Film aria-hidden />}
    <span>{asset.filename}</span><Pill>{copy.kinds[asset.kind]}</Pill>
  </Button>;
}

export function getYouTubeId(input: string): string | null {
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) return input;
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const hostname = url.hostname.replace(/^(www\.|m\.)/, '');
    const id = hostname === 'youtu.be' ? url.pathname.split('/')[1]
      : hostname === 'youtube.com' || hostname === 'youtube-nocookie.com' ? url.searchParams.get('v') ?? url.pathname.split('/')[2] : null;
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function AssetLibrary({ rt }: { rt: SessionRuntime }) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [search, setSearch] = useState('');
  const [youtube, setYouTube] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void listAssets(rt.roomId, rt.transport.getRoomToken(), controller.signal).then(setAssets)
      .catch(() => { if (!controller.signal.aborted) setError(copy.loadError); });
    return () => controller.abort();
  }, [rt]);

  const upload = async (files: File[]) => {
    if (!files.length || busy.current) return;
    busy.current = true;
    setError(null);
    setProgress(0);
    try {
      for (const [index, file] of files.entries()) {
        const asset = await uploadAsset(rt.roomId, rt.transport.getRoomToken(), file, (value) => setProgress((index * 100 + value) / files.length));
        setAssets((current) => [asset, ...current]);
      }
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : copy.uploadError);
    } finally {
      setProgress(null);
      busy.current = false;
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const placeAsset = async (asset: Asset, point?: Point) => {
    const src = assetUrl(asset.url);
    if (asset.kind === 'image') {
      const position = point ?? boardCenter(rt);
      const measured = await inspectImage(src, asset.mime).catch(() => ({ framed: true, width: 260, height: 200 }));
      place(rt, { kind: 'image', src, title: asset.filename, framed: measured.framed }, measured.width, measured.height, position);
    } else if (asset.kind === 'pdf') place(rt, { kind: 'pdf', src, page: 1, currentPage: 1 }, 320, 420, point);
    else place(rt, { kind: 'video', src }, 400, 236, point);
  };

  return <div className="library-assets">
    <div className="library-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
      event.preventDefault();
      void upload(Array.from(event.dataTransfer.files));
    }}>
      <Button disabled={progress !== null} onClick={() => fileInput.current?.click()}><Upload aria-hidden />{copy.upload}</Button>
      <p>{copy.drop}</p>
      <input ref={fileInput} type="file" multiple accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.mp4,.webm" hidden data-testid="asset-upload-input"
        onChange={(event) => void upload(Array.from(event.currentTarget.files ?? []))} />
      {progress !== null && <progress aria-label={copy.uploading} value={progress} max={100} />}
    </div>
    {error && <p role="alert">{error}</p>}
    <input className="session-input" type="search" aria-label={copy.nameFilter} placeholder={copy.nameFilter} value={search}
      onChange={(event) => setSearch(event.target.value)} />
    {assets.length > 0 && <div className="library-grid">
      {assets.filter((asset) => asset.filename.toLowerCase().includes(search.trim().toLowerCase())).map((asset) => (
        <AssetCard key={asset.id} asset={asset} rt={rt} onPlace={(point) => void placeAsset(asset, point)} />
      ))}
    </div>}
    <form className="library-youtube" onSubmit={(event) => {
      event.preventDefault();
      const id = getYouTubeId(youtube.trim());
      if (!id) { setError(copy.invalidYouTube); return; }
      setError(null);
      place(rt, { kind: 'youtube', youtubeId: id }, 420, 254);
      setYouTube('');
    }}>
      <input className="session-input" aria-label={copy.youtube} placeholder={copy.youtube} value={youtube} onChange={(event) => setYouTube(event.target.value)} />
      <Button type="submit" disabled={!youtube.trim()}>{copy.addYouTube}</Button>
    </form>
  </div>;
}
