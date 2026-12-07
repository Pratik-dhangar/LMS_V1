import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import type { ImageObj, PdfObj, VideoObj, YoutubeObj } from '@live-session-studio/protocol';
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, IconButton } from '../../../ui/primitives';
import { sendObjectUpdate } from '../../board/boardActions';
import type { BoardState } from '../../board/boardStore';
import { drawStroke } from '../../board/StrokeCanvas';
import type { SendRelayFn } from '../../board/viewSync';
import { assetCopy as copy } from './assetStrings';
import { YoutubeTile } from './YoutubeTile';
import './assets.css';

type Status = 'loading' | 'ready' | 'error';
export type MediaSyncProps = { store: StoreApi<BoardState>; send?: SendRelayFn; trainer: boolean };

export function AssetStatus({ status, children }: { status: Status; children: ReactNode }) {
  return <div className="board-media" data-load-state={status}>
    {children}
    {status !== 'ready' && <div className={`board-media-status ${status}`} role={status === 'error' ? 'alert' : 'status'}>
      {status === 'loading' ? copy.loading : copy.failed}
    </div>}
  </div>;
}

export function ImageTile({ image, label }: { image: ImageObj; label: string }) {
  const [status, setStatus] = useState<Status>('loading');
  return <AssetStatus status={status}>
    <img src={image.src} alt={image.title ?? label} className="board-media-image" draggable={false}
      onLoad={() => setStatus('ready')} onError={() => setStatus('error')} />
  </AssetStatus>;
}

function useSettledScale(store: StoreApi<BoardState>) {
  const [scale, setScale] = useState(() => store.getState().camera.scale);
  useEffect(() => {
    let timer: number | undefined;
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.camera.scale === previous.camera.scale) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setScale(state.camera.scale), 200);
    });
    return () => { window.clearTimeout(timer); unsubscribe(); };
  }, [store]);
  return scale;
}

function PdfTile({ object, store, send, trainer }: MediaSyncProps & { object: PdfObj }) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const canvas = useRef<HTMLCanvasElement>(null);
  const annotCanvas = useRef<HTMLCanvasElement>(null);
  const scale = useSettledScale(store);
  const strokes = useStore(store, (s) => s.strokes);
  const liveStrokes = useStore(store, (s) => s.liveStrokes);
  const page = object.currentPage ?? object.page;
  useEffect(() => {
    let closed = false;
    let task: PDFDocumentLoadingTask | undefined;
    void Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(async ([pdf, worker]) => {
      if (closed) return;
      pdf.GlobalWorkerOptions.workerSrc = worker.default;
      task = pdf.getDocument({ url: object.src });
      const result = await task.promise;
      if (!closed) setDocument(result);
    }).catch(() => { if (!closed) setStatus('error'); });
    return () => { closed = true; void task?.destroy().catch(() => undefined); };
  }, [object.src]);

  useEffect(() => {
    if (!document) return;
    let closed = false;
    let rendering: RenderTask | undefined;
    void document.getPage(Math.min(page, document.numPages)).then(async (pdfPage) => {
      if (closed || !canvas.current) return;
      const sketch = canvas.current;
      const natural = pdfPage.getViewport({ scale: 1 });
      const expectedH = object.w * (natural.height / Math.max(1, natural.width));
      if (trainer && send && Math.abs(object.h - expectedH) / Math.max(1, expectedH) > 0.01) {
        sendObjectUpdate(store, object.id, { h: expectedH, numPages: document.numPages }, send);
      }
      const resolution = Math.min(3072, Math.max(90, object.w * scale * window.devicePixelRatio));
      const viewport = pdfPage.getViewport({ scale: resolution / Math.max(1, natural.width) });
      sketch.width = Math.floor(viewport.width);
      sketch.height = Math.floor(viewport.height);
      if (annotCanvas.current) {
        annotCanvas.current.width = sketch.width;
        annotCanvas.current.height = sketch.height;
      }
      rendering = pdfPage.render({ canvas: sketch, viewport });
      await rendering.promise;
      if (!closed) setStatus('ready');
    }).catch(() => { if (!closed) setStatus('error'); });
    return () => { closed = true; rendering?.cancel(); };
  }, [document, page, scale, object.w, object.h, object.id, store, send, trainer]);

  useEffect(() => {
    const el = annotCanvas.current;
    if (!el) return;
    const w = Math.max(1, Math.round(object.w * scale * window.devicePixelRatio));
    const h = Math.max(1, Math.round(object.h * scale * window.devicePixelRatio));
    if (el.width !== w || el.height !== h) {
      el.width = w;
      el.height = h;
    }
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, el.width, el.height);
    const inkColor = getComputedStyle(el).getPropertyValue('--studio-ink').trim() || '#0f172a';
    const drawAnchored = (s: (typeof strokes)[number]) => {
      if (s.anchor?.objectId !== object.id || s.anchor.page !== page) return;
      const scaledPts: number[] = [];
      for (let i = 0; i < s.pts.length; i += 2) {
        scaledPts.push((s.pts[i] ?? 0) * el.width, (s.pts[i + 1] ?? 0) * el.height);
      }
      drawStroke(ctx, { ...s, pts: scaledPts, width: Math.max(1, s.width * el.width) }, inkColor);
    };
    for (const s of strokes) drawAnchored(s);
    for (const ls of Object.values(liveStrokes)) drawAnchored(ls);
  }, [strokes, liveStrokes, object.id, object.w, object.h, page, scale, status]);

  const turnPage = async (direction: number) => {
    if (!document || !send) return;
    const next = Math.max(1, Math.min(document.numPages, page + direction));
    const nextPage = await document.getPage(next);
    const nat = nextPage.getViewport({ scale: 1 });
    const nextH = object.w * (nat.height / Math.max(1, nat.width));
    sendObjectUpdate(store, object.id, { page: next, currentPage: next, numPages: document.numPages, h: nextH }, send);
  };
  return <AssetStatus status={status}>
    <div className="board-pdf-header">PDF</div>
    <canvas ref={canvas} className="board-pdf-page" />
    <canvas ref={annotCanvas} className="board-pdf-annot" />
    {document && <div className="board-pdf-controls" onPointerDown={trainer ? (event) => event.stopPropagation() : undefined}>
      {trainer && <IconButton label={copy.prev} disabled={page <= 1} onClick={() => void turnPage(-1)}><ChevronLeft aria-hidden /></IconButton>}
      <span data-testid="pdf-page-number">{page} / {document.numPages}</span>
      {trainer && <IconButton label={copy.next} disabled={page >= document.numPages} onClick={() => void turnPage(1)}><ChevronRight aria-hidden /></IconButton>}
    </div>}
  </AssetStatus>;
}

function VideoBoardTile({ object, store, send, trainer }: MediaSyncProps & { object: VideoObj }) {
  const video = useRef<HTMLVideoElement>(null);
  const lastSent = useRef(-Infinity);
  const restored = useRef(false);
  const [status, setStatus] = useState<Status>('loading');
  const [needsTap, setNeedsTap] = useState(false);
  const state = useStore(store, (board) => board.ephemeralState[`media_state:${object.id}`]);
  const update = (force: boolean) => {
    const player = video.current;
    if (!trainer || !player || !send || (!force && (player.paused || performance.now() - lastSent.current < 650))) return;
    lastSent.current = performance.now();
    const data = { id: object.id, playing: !player.paused && !player.ended, currentTime: player.currentTime };
    store.getState().setEphemeral('media_state', data);
    send('trainer', 'ephemeral', { topic: 'media_state', data });
  };

  useEffect(() => {
    const player = video.current;
    if (!player || status !== 'ready' || (trainer && restored.current)) return;
    const source = state ?? object;
    if (typeof source.currentTime === 'number' && Math.abs(player.currentTime - source.currentTime) > .5) {
      player.currentTime = Math.min(player.duration || source.currentTime, source.currentTime);
    }
    if (source.playing === true && player.paused) {
      void player.play().catch(() => {
        if (trainer || store.getState().ephemeralState[`media_state:${object.id}`]?.playing === false) return;
        player.muted = true;
        void player.play().then(() => setNeedsTap(true), () => setNeedsTap(true));
      });
    } else if (source.playing === false && !player.paused) player.pause();
    restored.current = true;
  }, [object, state, status, store, trainer]);

  return <AssetStatus status={status}>
    <video ref={video} className="board-uploaded-video" src={object.src} playsInline preload="metadata" controls={trainer}
      onPointerDown={trainer ? (event) => event.stopPropagation() : undefined}
      onLoadedMetadata={() => setStatus('ready')} onError={() => setStatus('error')}
      onPlay={() => update(true)} onPause={() => update(true)} onEnded={() => update(true)} onSeeked={() => update(true)}
      onTimeUpdate={() => update(false)} />
    {!trainer && needsTap && <Button className="board-media-enable" onPointerDown={(event) => event.stopPropagation()} onClick={() => {
      const player = video.current;
      if (!player) return;
      player.muted = false;
      if (state?.playing) void player.play().catch(() => undefined);
      setNeedsTap(false);
    }}>{copy.startPlayback}</Button>}
  </AssetStatus>;
}

export function RichTile({ object, ...props }: MediaSyncProps & { object: PdfObj | VideoObj | YoutubeObj }) {
  if (object.kind === 'pdf') return <PdfTile key={object.src} object={object} {...props} />;
  if (object.kind === 'video') return <VideoBoardTile key={object.src} object={object} {...props} />;
  return <YoutubeTile key={object.youtubeId} object={object} {...props} />;
}
