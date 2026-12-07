import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { TextObj } from '@live-session-studio/protocol';
import type { BoardState } from './boardStore';
import { screenToWorld, type Point } from './camera';
import type { SendRelayFn } from './viewSync';
import { sendObjectAdd } from './boardActions';
import { useCursorLayer } from './CursorLayer';

type Shape = { kind: 'rectangle' | 'ellipse' | 'triangle' | 'arrow' | 'line'; start: Point; end: Point; id: number };
type TextCreation = { start: Point; end: Point; id: number };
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
  const textCreation = useRef<TextCreation | null>(null);
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = container.current!.getBoundingClientRect();
    return screenToWorld(store.getState().camera, event.clientX - box.left, event.clientY - box.top);
  };
  useEffect(() => store.subscribe((state, previous) => {
    if (state.tool !== previous.tool) { drawing.current = null; textCreation.current = null; }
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
        const targetEl = event.target as HTMLElement | null;
        if (state.editingTextId && targetEl?.closest('[data-testid^="text-editor-"]')) {
          return;
        }
        if (state.role === 'trainer' && state.tool === 'text' && event.button === 0 && event.isPrimary && send) {
          event.preventDefault(); event.stopPropagation();
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
          const start = point(event);
          textCreation.current = { start, end: start, id: event.pointerId };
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
        const textDrag = textCreation.current;
        if (textDrag && textDrag.id === event.pointerId) {
          event.stopPropagation();
          textCreation.current = { ...textDrag, end: point(event) };
          return;
        }
        const active = drawing.current;
        if (!active || active.id !== event.pointerId) return;
        event.stopPropagation();
        drawing.current = { ...active, end: endPoint(active, point(event), event.shiftKey) };

      },
      onPointerUpCapture: (event: PointerEvent<HTMLDivElement>) => {
        stopLaser(event);
        const textDrag = textCreation.current;
        if (textDrag && textDrag.id === event.pointerId) {
          event.stopPropagation();
          textCreation.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          const end = point(event);
          const state = store.getState();
          const dxScreen = Math.abs(end.x - textDrag.start.x) * state.camera.scale;
          const dyScreen = Math.abs(end.y - textDrag.start.y) * state.camera.scale;
          const isDrag = Math.hypot(dxScreen, dyScreen) > 8;
          const x = isDrag ? Math.min(textDrag.start.x, end.x) : textDrag.start.x;
          const y = isDrag ? Math.min(textDrag.start.y, end.y) : textDrag.start.y;
          const fontSize = state.textFontSize / state.camera.scale;
          const w = isDrag ? Math.max(80 / state.camera.scale, Math.abs(end.x - textDrag.start.x)) : 0;
          const h = Math.max(fontSize * 1.35 + 8 / state.camera.scale, isDrag ? Math.abs(end.y - textDrag.start.y) : 0);
          const draft: TextObj = {
            id: crypto.randomUUID(),
            kind: 'text',
            x,
            y,
            w,
            h,
            z: state.objects.reduce((max, item) => Math.max(max, item.z), 0) + 1,
            rev: 1,
            text: '',
            fontSize,
            bold: state.textBold,
            align: state.textAlign,
          };
          state.setPendingTextDraft(draft);
          state.setEditingTextId(draft.id);
          state.setSelection([draft.id]);
          state.setTool('select');
          return;
        }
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
          ? sendObjectAdd(store, { ...base, kind: 'arrow', head: next.kind === 'line' ? 'none' : state.arrowHead,
            dir: next.start.y <= next.end.y ? next.start.x <= next.end.x ? 'tl-br' : 'tr-bl' : next.start.x <= next.end.x ? 'bl-tr' : 'br-tl' }, send)
          : sendObjectAdd(store, { ...base, kind: 'shape', shape: next.kind === 'rectangle' ? 'rect' : next.kind,
            fill: state.shapeFill }, send);
        state.setSelection([added.id]);
        state.setTool('select');
      },
      onPointerCancelCapture: () => { drawing.current = null; textCreation.current = null; },
      onLostPointerCapture: () => { drawing.current = null; textCreation.current = null; },
      onPointerLeave: () => {
        presence.hide();
      },
    },
    visual: <>{presence.visual}<TeachingPointerVisual store={store} drawing={drawing} textCreation={textCreation} /></>,
  };
}

function TeachingPointerVisual({ store, drawing, textCreation }: {
  store: StoreApi<BoardState>; drawing: RefObject<Shape | null>; textCreation: RefObject<TextCreation | null>;
}) {
  const path = useRef<SVGPathElement>(null);
  useEffect(() => {
    let frame = 0;
    const paint = () => {
      const element = path.current;
      const shape = drawing.current;
      const textBox = textCreation.current;
      if (element) {
        if (shape) {
          element.style.display = '';
          const camera = store.getState().camera;
          const x1 = shape.start.x * camera.scale + camera.tx, y1 = shape.start.y * camera.scale + camera.ty;
          const x2 = shape.end.x * camera.scale + camera.tx, y2 = shape.end.y * camera.scale + camera.ty;
          const x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
          let d = 'M'+x1+' '+y1+' L'+x2+' '+y2;
          if (shape.kind === 'rectangle') d = 'M'+x+' '+y+' h'+w+' v'+h+' h'+(-w)+' Z';
          if (shape.kind === 'triangle') d = 'M'+(x+w/2)+' '+y+' L'+(x+w)+' '+(y+h)+' L'+x+' '+(y+h)+' Z';
          if (shape.kind === 'ellipse' && w && h) d = 'M'+x+' '+(y+h/2)+' a'+(w/2)+' '+(h/2)+' 0 1 0 '+w+' 0 a'+(w/2)+' '+(h/2)+' 0 1 0 '+(-w)+' 0';
          element.setAttribute('d', d);
        } else if (textBox) {
          const camera = store.getState().camera;
          const x1 = textBox.start.x * camera.scale + camera.tx, y1 = textBox.start.y * camera.scale + camera.ty;
          const x2 = textBox.end.x * camera.scale + camera.tx, y2 = textBox.end.y * camera.scale + camera.ty;
          if (Math.hypot(x2 - x1, y2 - y1) > 8) {
            element.style.display = '';
            const x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
            element.setAttribute('d', `M${x} ${y} h${w} v${h} h${-w} Z`);
          } else {
            element.style.display = 'none';
          }
        } else {
          element.style.display = 'none';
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
