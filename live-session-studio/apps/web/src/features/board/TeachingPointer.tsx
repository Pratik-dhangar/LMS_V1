import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import type { BoardState } from './boardStore';
import { screenToWorld, type Point } from './camera';
import type { SendRelayFn } from './viewSync';
import { sendObjectAdd } from './boardActions';

type Cursor = Point & { laser: boolean; displayName: string; time: number };
type Shape = { kind: 'rectangle' | 'ellipse' | 'arrow'; start: Point; end: Point; id: number };
const shapeKinds = new Set(['rectangle', 'ellipse', 'arrow']);

function endPoint(shape: Shape, point: Point, constrained: boolean): Point {
  if (!constrained) return point;
  const dx = point.x - shape.start.x;
  const dy = point.y - shape.start.y;
  if (shape.kind === 'arrow') {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * Math.PI / 12;
    const length = Math.hypot(dx, dy);
    return { x: shape.start.x + Math.cos(angle) * length, y: shape.start.y + Math.sin(angle) * length };
  }
  const size = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: shape.start.x + (dx < 0 ? -size : size), y: shape.start.y + (dy < 0 ? -size : size) };
}

function geometry(shape: Shape, padding: number) {
  const x = Math.min(shape.start.x, shape.end.x) - padding;
  const y = Math.min(shape.start.y, shape.end.y) - padding;
  const w = Math.max(padding * 2 + 1, Math.abs(shape.end.x - shape.start.x) + padding * 2);
  const h = Math.max(padding * 2 + 1, Math.abs(shape.end.y - shape.start.y) + padding * 2);
  const path = shape.kind === 'rectangle'
    ? `<rect x="${padding}" y="${padding}" width="${w - 2 * padding}" height="${h - 2 * padding}" rx="${padding}"/>`
    : shape.kind === 'ellipse'
      ? `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${(w - 2 * padding) / 2}" ry="${(h - 2 * padding) / 2}"/>`
      : `<path d="M${shape.start.x - x} ${shape.start.y - y} L${shape.end.x - x} ${shape.end.y - y}" marker-end="url(#head)"/>`;
  return { x, y, w, h, path };
}

export function useTeachingPointer(store: StoreApi<BoardState>, container: RefObject<HTMLDivElement | null>, send?: SendRelayFn) {
  const [cursor, setCursor] = useState<Cursor[]>([]);
  const [local, setLocal] = useState<Cursor[]>([]);
  const [shape, setShape] = useState<Shape | null>(null);
  const drawing = useRef<Shape | null>(null);
  const lastSent = useRef(0);
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = container.current!.getBoundingClientRect();
    return screenToWorld(store.getState().camera, event.clientX - box.left, event.clientY - box.top);
  };
  useEffect(() => {
    const off = store.subscribe((state, previous) => {
      if (state.ephemeralState.cursor !== previous.ephemeralState.cursor) {
        const data = state.ephemeralState.cursor;
        if (!data || data.visible === false) { setCursor([]); return; }
        if (typeof data.x !== 'number' || typeof data.y !== 'number') return;
        const next = { x: data.x, y: data.y, laser: data.laser === true, time: Date.now(),
          displayName: typeof data.displayName === 'string' ? data.displayName : 'Participant' };
        setCursor((old) => [...(next.laser ? old.slice(-7) : []), next]);
      }
      if (state.tool !== previous.tool) {
        drawing.current = null;
        setShape(null);
        setLocal([]);
      }
    });
    const timer = window.setInterval(() => {
      const fresh = (points: Cursor[]) => points.filter((item) => Date.now() - item.time < (item.laser ? 650 : 1800));
      setCursor((old) => old.length ? fresh(old) : old);
      setLocal((old) => old.length ? fresh(old) : old);
    }, 100);
    return () => { off(); window.clearInterval(timer); };
  }, [store]);

  const announce = (event: PointerEvent<HTMLDivElement>) => {
    if (Date.now() - lastSent.current < 50) return;
    lastSent.current = Date.now();
    const state = store.getState();
    const position = point(event);
    const laser = state.tool === 'laser';
    send?.(state.role, 'ephemeral', { topic: 'cursor', data: { ...position, laser, visible: true } });
    if (laser) setLocal((old) => [...old.slice(-7), { ...position, laser, time: Date.now(), displayName: '' }]);
  };
  const stopLaser = (event: PointerEvent<HTMLDivElement>) => {
    if (store.getState().tool === 'laser') { event.preventDefault(); event.stopPropagation(); }
  };
  return {
    handlers: {
      onPointerDownCapture: (event: PointerEvent<HTMLDivElement>) => {
        announce(event);
        stopLaser(event);
        const state = store.getState();
        if (state.role !== 'trainer' || !shapeKinds.has(state.tool) || event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        const start = point(event);
        drawing.current = { start, end: start, kind: state.tool as Shape['kind'], id: event.pointerId };
        setShape(drawing.current);
      },
      onPointerMoveCapture: (event: PointerEvent<HTMLDivElement>) => {
        announce(event);
        stopLaser(event);
        const active = drawing.current;
        if (!active || active.id !== event.pointerId) return;
        event.stopPropagation();
        drawing.current = { ...active, end: endPoint(active, point(event), event.shiftKey) };
        setShape(drawing.current);
      },
      onPointerUpCapture: (event: PointerEvent<HTMLDivElement>) => {
        stopLaser(event);
        const active = drawing.current;
        if (!active || active.id !== event.pointerId) return;
        event.stopPropagation();
        drawing.current = null;
        setShape(null);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        const next = { ...active, end: endPoint(active, point(event), event.shiftKey) };
        const state = store.getState();
        if (!send || Math.hypot(next.end.x - next.start.x, next.end.y - next.start.y) * state.camera.scale < 6) return;
        const padding = 10 / state.camera.scale;
        const { x, y, w, h, path } = geometry(next, padding);
        const color = /^#[0-9a-f]{6}$/i.test(state.penColor) ? state.penColor : '#334155';
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><defs><marker id="head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="${color}"/></marker></defs><g fill="none" stroke="${color}" stroke-width="${3 / state.camera.scale}" stroke-linejoin="round">${path}</g></svg>`;
        const added = sendObjectAdd(store, { id: crypto.randomUUID(), kind: 'image', x, y, w, h,
          z: state.objects.reduce((max, item) => Math.max(max, item.z), 0) + 1, rev: 1,
          src: `data:image/svg+xml,${encodeURIComponent(svg)}`, title: next.kind, framed: false }, send);
        state.setSelection([added.id]);
        state.setTool('select');
      },
      onPointerCancelCapture: () => { drawing.current = null; setShape(null); },
      onLostPointerCapture: () => { drawing.current = null; setShape(null); },
      onPointerLeave: () => {
        send?.(store.getState().role, 'ephemeral', { topic: 'cursor', data: { visible: false } });
      },
    },
    visual: <TeachingPointerVisual store={store} remote={cursor} local={local} shape={shape} />,
  };
}

function TeachingPointerVisual({ store, remote, local, shape }: {
  store: StoreApi<BoardState>; remote: Cursor[]; local: Cursor[]; shape: Shape | null;
}) {
  const camera = useStore(store, (state) => state.camera);
  const points = [...local, ...remote];
  const latest = remote.at(-1);
  return <div className="teaching-pointer-layer" aria-hidden="true">
    <svg width="100%" height="100%">
      {points.map((p, index) => <circle key={index} cx={p.x * camera.scale + camera.tx} cy={p.y * camera.scale + camera.ty}
        r={p.laser ? 5 : 3} fill={p.laser ? '#ef4444' : '#2563eb'} opacity={p.laser ? (index + 1) / points.length : 1} />)}
      {shape?.kind === 'arrow' && <path d={`M${shape.start.x * camera.scale + camera.tx} ${shape.start.y * camera.scale + camera.ty} L${shape.end.x * camera.scale + camera.tx} ${shape.end.y * camera.scale + camera.ty}`}
        stroke="var(--studio-accent)" strokeWidth="2" strokeDasharray="5 4" />}
      {shape && shape.kind !== 'arrow' && <rect x={Math.min(shape.start.x, shape.end.x) * camera.scale + camera.tx}
        y={Math.min(shape.start.y, shape.end.y) * camera.scale + camera.ty}
        width={Math.abs(shape.end.x - shape.start.x) * camera.scale} height={Math.abs(shape.end.y - shape.start.y) * camera.scale}
        rx={shape.kind === 'ellipse' ? '50%' : 0} fill="none" stroke="var(--studio-accent)" strokeWidth="2" />}
    </svg>
    {latest && <span className="teaching-cursor-name" style={{ left: latest.x * camera.scale + camera.tx + 9, top: latest.y * camera.scale + camera.ty + 9 }}>{latest.displayName}</span>}
  </div>;
}
