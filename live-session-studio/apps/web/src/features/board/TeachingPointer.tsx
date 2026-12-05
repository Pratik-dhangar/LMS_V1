import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { BoardState } from './boardStore';
import { screenToWorld, type Point } from './camera';
import type { SendRelayFn } from './viewSync';
import { sendObjectAdd } from './boardActions';
import { useCursorLayer } from './CursorLayer';

type Shape = { kind: 'rectangle' | 'ellipse' | 'triangle' | 'arrow' | 'line'; start: Point; end: Point; id: number };
const shapeKinds = new Set(['rectangle', 'ellipse', 'triangle', 'arrow', 'line']);

function endPoint(shape: Shape, point: Point, constrained: boolean): Point {
  if (!constrained) return point;
  const dx = point.x - shape.start.x;
  const dy = point.y - shape.start.y;
  if ((shape.kind === 'arrow' || shape.kind === 'line')) {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4;
    const length = Math.hypot(dx, dy);
    return { x: shape.start.x + Math.cos(angle) * length, y: shape.start.y + Math.sin(angle) * length };
  }
  const size = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: shape.start.x + (dx < 0 ? -size : size), y: shape.start.y + (dy < 0 ? -size : size) * (shape.kind === 'triangle' ? Math.sqrt(3) / 2 : 1) };
}


export function useTeachingPointer(store: StoreApi<BoardState>, container: RefObject<HTMLDivElement | null>, send?: SendRelayFn) {
  const presence = useCursorLayer(store, container, send);
  const drawing = useRef<Shape | null>(null);
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = container.current!.getBoundingClientRect();
    return screenToWorld(store.getState().camera, event.clientX - box.left, event.clientY - box.top);
  };
  useEffect(() => store.subscribe((state, previous) => {
    if (state.tool !== previous.tool) { drawing.current = null;  }
  }), [store]);
  const announce = presence.announce;
  const stopLaser = (event: PointerEvent<HTMLDivElement>) => {
    if (store.getState().tool === 'laser') { event.preventDefault(); event.stopPropagation(); }
  };
  return {
    handlers: {
      onPointerDownCapture: (event: PointerEvent<HTMLDivElement>) => {
        announce(event);
        stopLaser(event);
        const state = store.getState();
        if (state.role === 'trainer' && state.tool === 'text' && event.button === 0 && send) {
          event.preventDefault(); event.stopPropagation();
          const position = point(event);
          const added = sendObjectAdd(store, { kind: 'text', id: crypto.randomUUID(), text: 'Text',
            x: position.x, y: position.y, w: 200 / state.camera.scale, h: 60 / state.camera.scale, fontSize: 24 / state.camera.scale,
            z: state.objects.reduce((max, item) => Math.max(max, item.z), 0) + 1, rev: 1 }, send);
          state.setTool('select'); state.setSelection([added.id]);
          return;
        }
        if (state.role !== 'trainer' || !shapeKinds.has(state.tool) || event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        const start = point(event);
        drawing.current = { start, end: start, kind: state.tool as Shape['kind'], id: event.pointerId };

      },
      onPointerMoveCapture: (event: PointerEvent<HTMLDivElement>) => {
        announce(event);
        stopLaser(event);
        const active = drawing.current;
        if (!active || active.id !== event.pointerId) return;
        event.stopPropagation();
        drawing.current = { ...active, end: endPoint(active, point(event), event.shiftKey) };

      },
      onPointerUpCapture: (event: PointerEvent<HTMLDivElement>) => {
        stopLaser(event);
        const active = drawing.current;
        if (!active || active.id !== event.pointerId) return;
        event.stopPropagation();
        drawing.current = null;

        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        const next = { ...active, end: endPoint(active, point(event), event.shiftKey) };
        const state = store.getState();
        if (!send || Math.hypot(next.end.x - next.start.x, next.end.y - next.start.y) * state.camera.scale < 6) return;
        const x = Math.min(next.start.x, next.end.x), y = Math.min(next.start.y, next.end.y);
        const w = Math.max(1, Math.abs(next.end.x - next.start.x)), h = Math.max(1, Math.abs(next.end.y - next.start.y));
        const color = /^#[0-9a-f]{6}$/i.test(state.penColor) ? state.penColor : '#334155';
        const base = { id: crypto.randomUUID(), x, y, w, h,
          z: state.objects.reduce((max, item) => Math.max(max, item.z), 0) + 1, rev: 1,
          stroke: color, strokeWidth: 3 / state.camera.scale };
        const added = next.kind === 'arrow' || next.kind === 'line'
          ? sendObjectAdd(store, { ...base, kind: 'arrow', head: next.kind === 'line' ? 'none' : 'end',
            dir: next.start.y <= next.end.y ? next.start.x <= next.end.x ? 'tl-br' : 'tr-bl' : next.start.x <= next.end.x ? 'bl-tr' : 'br-tl' }, send)
          : sendObjectAdd(store, { ...base, kind: 'shape', shape: next.kind === 'rectangle' ? 'rect' : next.kind,
            fill: state.shapeFill }, send);
        state.setSelection([added.id]);
        state.setTool('select');
      },
      onPointerCancelCapture: () => { drawing.current = null;  },
      onLostPointerCapture: () => { drawing.current = null;  },
      onPointerLeave: () => {
        presence.hide();
      },
    },
    visual: <>{presence.visual}<TeachingPointerVisual store={store} drawing={drawing} /></>,
  };
}

function TeachingPointerVisual({ store, drawing }: {
  store: StoreApi<BoardState>; drawing: RefObject<Shape | null>;
}) {
  const path = useRef<SVGPathElement>(null);
  useEffect(() => {
    let frame = 0;
    const paint = () => {
      const element = path.current;
      const shape = drawing.current;
      if (element) {
        element.style.display = shape ? '' : 'none';
        if (shape) {
          const camera = store.getState().camera;
          const x1 = shape.start.x * camera.scale + camera.tx, y1 = shape.start.y * camera.scale + camera.ty;
          const x2 = shape.end.x * camera.scale + camera.tx, y2 = shape.end.y * camera.scale + camera.ty;
          const x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
          let d = 'M'+x1+' '+y1+' L'+x2+' '+y2;
          if (shape.kind === 'rectangle') d = 'M'+x+' '+y+' h'+w+' v'+h+' h'+(-w)+' Z';
          if (shape.kind === 'triangle') d = 'M'+(x+w/2)+' '+y+' L'+(x+w)+' '+(y+h)+' L'+x+' '+(y+h)+' Z';
          if (shape.kind === 'ellipse' && w && h) d = 'M'+x+' '+(y+h/2)+' a'+(w/2)+' '+(h/2)+' 0 1 0 '+w+' 0 a'+(w/2)+' '+(h/2)+' 0 1 0 '+(-w)+' 0';
          element.setAttribute('d', d);
        }
      }
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [store, drawing]);
  return <svg className="teaching-pointer-layer" width="100%" height="100%" aria-hidden="true">
    <path ref={path} fill="none" stroke="var(--studio-accent)" strokeWidth="2" strokeDasharray="5 4" />
  </svg>;
}
