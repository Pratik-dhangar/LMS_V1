import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { BoardState } from './boardStore';
import { screenToWorld } from './camera';
import type { SendRelayFn } from './viewSync';

type Sample = { x: number; y: number; time: number; laser: boolean; name: string };

export function interpolateCursor(previous: { x: number; y: number }, target: { x: number; y: number }, elapsed: number) {
  const amount = Math.min(1, Math.max(0, elapsed / 70));
  return { x: previous.x + (target.x - previous.x) * amount, y: previous.y + (target.y - previous.y) * amount };
}

export function useCursorLayer(store: StoreApi<BoardState>, board: RefObject<HTMLDivElement | null>, send?: SendRelayFn) {
  const layer = useRef<SVGSVGElement>(null);
  const local = useRef<Sample[]>([]);
  const remote = useRef<Sample[]>([]);
  const drawn = useRef<{ x: number; y: number } | null>(null);
  const lastSent = useRef(-Infinity);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const active = useRef(false);
  const hide = () => {
    clearTimeout(hideTimer.current);
    if (!active.current) return;
    active.current = false;
    send?.(store.getState().role, 'ephemeral', { topic: 'cursor', data: { x: 0, y: 0, state: 'hide' } });
  };

  useEffect(() => {
    const svg = layer.current;
    if (!svg) return;
    const ns = 'http://www.w3.org/2000/svg';
    const circles = Array.from({ length: 64 }, () => {
      const circle = document.createElementNS(ns, 'circle');
      circle.style.display = 'none'; svg.appendChild(circle); return circle;
    });
    const label = document.createElementNS(ns, 'text');
    label.setAttribute('fill', '#2563eb'); label.setAttribute('font-size', '12');
    label.setAttribute('paint-order', 'stroke'); label.setAttribute('stroke', 'var(--studio-surface)');
    label.setAttribute('stroke-width', '3');
    svg.appendChild(label);
    const unsubscribe = store.subscribe((state, previous) => {
      const data = state.ephemeralState.cursor;
      if (data !== previous.ephemeralState.cursor && data) {
        if (data.state === 'hide') { remote.current = []; drawn.current = null; return; }
        if (typeof data.x !== 'number' || typeof data.y !== 'number') return;
        const next = { x: data.x, y: data.y, time: performance.now(), laser: data.state === 'laser', name: String(data.displayName ?? 'Participant') };
        remote.current = [...(next.laser ? remote.current.slice(-29) : []), next];
      }
      if (state.sharePointer !== previous.sharePointer && !state.sharePointer) {
        hide();
      }
      if (state.tool !== previous.tool || (state.toolAccess.draw !== previous.toolAccess.draw && !state.toolAccess.draw && state.role === 'learner')) {
        hide(); local.current = [];
      }
    });
    let frame = 0;
    let previousTime = performance.now();
    const render = (now: number) => {
      const state = store.getState();
      const fresh = (sample: Sample) => now - sample.time < (sample.laser ? 1500 : 3000);
      local.current = local.current.filter(fresh);
      remote.current = remote.current.filter(fresh);
      const peer = state.role === 'trainer' && !state.showPeerCursor ? [] : remote.current;
      const newest = peer.at(-1);
      const points = [...local.current, ...peer];
      const elapsed = now - previousTime;
      previousTime = now;
      if (newest) {
        const target = { x: newest.x * state.camera.scale + state.camera.tx, y: newest.y * state.camera.scale + state.camera.ty };
        drawn.current = drawn.current
          ? interpolateCursor(drawn.current, target, elapsed)
          : target;
      } else drawn.current = null;
      circles.forEach((circle, index) => {
        const sample = points[index];
        if (!sample) { circle.style.display = 'none'; return; }
        circle.style.display = '';
        const position = sample === newest && !sample.laser && drawn.current
          ? drawn.current : { x: sample.x * state.camera.scale + state.camera.tx, y: sample.y * state.camera.scale + state.camera.ty };
        circle.setAttribute('cx', String(position.x)); circle.setAttribute('cy', String(position.y));
        circle.setAttribute('r', sample.laser ? '5' : '3');
        circle.setAttribute('fill', sample.laser ? '#ef4444' : '#2563eb');
        circle.setAttribute('opacity', String(sample.laser ? Math.max(0, 1 - (now - sample.time) / 1500) : 1));
        circle.dataset.worldX = String(sample.x); circle.dataset.worldY = String(sample.y);
      });
      label.textContent = newest?.name ?? '';
      if (newest) label.setAttribute('class', 'teaching-cursor-name');
      else label.removeAttribute('class');
      if (newest && drawn.current) {
        label.setAttribute('x', String(drawn.current.x + 10)); label.setAttribute('y', String(drawn.current.y + 18));
      }
      frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);
    return () => {
      unsubscribe(); hide(); cancelAnimationFrame(frame);
      for (const circle of circles) circle.remove();
      label.remove();
    };
  }, [board, store, send]);

  const announce = (event: PointerEvent<HTMLDivElement>) => {
    const state = store.getState();
    const laser = state.tool === 'laser' && (state.role === 'trainer' || state.toolAccess.draw);
    if (!laser && state.role === 'trainer' && !state.sharePointer) return;
    if (!laser && (event.pointerType === 'touch' || event.buttons !== 0)) return;
    if (performance.now() - lastSent.current < 50 || !board.current) return;
    const box = board.current.getBoundingClientRect();
    const point = screenToWorld(state.camera, event.clientX - box.left, event.clientY - box.top);
    lastSent.current = performance.now();
    active.current = true;
    send?.(state.role, 'ephemeral', { topic: 'cursor', data: { ...point, state: laser ? 'laser' : 'move', tool: state.tool } });
    if (laser) local.current = [...local.current.slice(-29), { ...point, time: performance.now(), laser: true, name: '' }];
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(hide, laser ? 1500 : 3000);
  };
  return {
    announce, hide,
    visual: <svg ref={layer} className="teaching-pointer-layer" aria-hidden="true" data-testid="cursor-layer" width="100%" height="100%" />,
  };
}
