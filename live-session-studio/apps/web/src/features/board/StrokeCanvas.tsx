import React from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { cullStrokes, toView } from './camera';
import type { BoardState, BoardStroke } from './boardStore';

export interface StrokeCanvasProps {
  store: StoreApi<BoardState>;
  objectLayerRef?: React.RefObject<HTMLDivElement | null>;
  showWorldGrid?: boolean;
}

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: BoardStroke, inkColor: string): void {
  const pts = stroke.pts;
  if (pts.length < 2) return;

  const color = stroke.color === 'ink' ? inkColor : stroke.color;
  ctx.globalAlpha = stroke.tool === 'highlighter' ? .35 : 1;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = stroke.tool === 'highlighter' ? 'butt' : 'round';
  ctx.lineJoin = 'round';

  const x0 = pts[0] ?? 0;
  const y0 = pts[1] ?? 0;

  if (pts.length === 2) {
    if (stroke.tool === 'highlighter') {
      ctx.fillRect(x0 - stroke.width / 2, y0 - stroke.width / 8, stroke.width, stroke.width / 4);
      return;
    }
    ctx.beginPath();
    ctx.arc(x0, y0, stroke.width * 0.5, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(x0, y0);

  if (pts.length === 4) {
    ctx.lineTo(pts[2] ?? x0, pts[3] ?? y0);
    ctx.stroke();
    return;
  }

  // Quadratic midpoint smoothing
  let i = 2;
  for (; i + 3 < pts.length; i += 2) {
    const cx = pts[i] ?? 0;
    const cy = pts[i + 1] ?? 0;
    const nx = pts[i + 2] ?? 0;
    const ny = pts[i + 3] ?? 0;
    const midX = (cx + nx) * 0.5;
    const midY = (cy + ny) * 0.5;
    ctx.quadraticCurveTo(cx, cy, midX, midY);
  }

  const lastX = pts[pts.length - 2] ?? x0;
  const lastY = pts[pts.length - 1] ?? y0;
  ctx.lineTo(lastX, lastY);
  ctx.stroke();
}

function drawWorldGrid(
  ctx: CanvasRenderingContext2D,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  scale: number,
): void {
  const step = 100;
  const startX = Math.floor(minX / step) * step;
  const startY = Math.floor(minY / step) * step;

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
  ctx.lineWidth = 1 / scale;
  ctx.beginPath();
  for (let x = startX; x <= maxX; x += step) {
    ctx.moveTo(x, minY);
    ctx.lineTo(x, maxY);
  }
  for (let y = startY; y <= maxY; y += step) {
    ctx.moveTo(minX, y);
    ctx.lineTo(maxX, y);
  }
  ctx.stroke();

  // Origin crosshair
  if (minX <= 20 && maxX >= -20 && minY <= 20 && maxY >= -20) {
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.35)';
    ctx.lineWidth = 1.5 / scale;
    ctx.beginPath();
    ctx.moveTo(-20, 0);
    ctx.lineTo(20, 0);
    ctx.moveTo(0, -20);
    ctx.lineTo(0, 20);
    ctx.stroke();
  }
}

export const StrokeCanvas: React.FC<StrokeCanvasProps> = ({ store, objectLayerRef, showWorldGrid = true }) => {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let isDirty = true;
    const getInkColor = () => getComputedStyle(canvas).getPropertyValue('--studio-ink').trim() || '#f3eee8';
    let inkColor = getInkColor();
    const themeObserver = new MutationObserver(() => {
      inkColor = getInkColor();
      isDirty = true;
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    let dpr = Math.max(1, window.devicePixelRatio || 1);

    const syncBackingSize = (width: number, height: number): void => {
      dpr = Math.max(1, window.devicePixelRatio || 1);
      const targetW = Math.max(1, Math.round(width * dpr));
      const targetH = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    };

    const renderFrame = (): void => {
      rafId = requestAnimationFrame(renderFrame);
      const state = store.getState();
      if (!isDirty && !state.dirty) return;

      isDirty = false;
      if (state.dirty) {
        state.markClean();
      }

      const { width, height } = state.viewport;
      if (width <= 0 || height <= 0) return;

      syncBackingSize(width, height);
      const { scale, tx, ty } = state.camera;

      // Update DOM ObjectLayer transform in the same rAF loop
      const objEl = objectLayerRef?.current;
      if (objEl) {
        objEl.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
        objEl.style.setProperty('--board-scale', String(scale));
        objEl.style.setProperty('--board-inverse-scale', String(1 / scale));
      }

      performance.mark('board-draw-start');

      // Clear backing store in identity coordinates
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Apply HiDPI world-to-screen camera transform
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * tx, dpr * ty);

      const view = toView(state.camera, width, height);
      const minX = view.cx - view.w * 0.5;
      const minY = view.cy - view.h * 0.5;
      const maxX = view.cx + view.w * 0.5;
      const maxY = view.cy + view.h * 0.5;

      const visibleStrokes = cullStrokes(state.strokes, view);
      for (let i = 0; i < visibleStrokes.length; i++) {
        const s = visibleStrokes[i];
        if (s && !s.anchor) drawStroke(ctx, s, inkColor);
      }

      const path = state.eraserPath;
      ctx.globalAlpha = 1;
      const eraserRadius = state.eraserSizePx / (2 * scale);
      if (path.length >= 2) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = ctx.strokeStyle = '#000';
        ctx.lineWidth = eraserRadius * 2;
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.arc(path[0]!, path[1]!, eraserRadius, 0, Math.PI * 2);
        ctx.fill();
        if (path.length > 2) {
          ctx.beginPath();
          ctx.moveTo(path[0]!, path[1]!);
          for (let i = 2; i < path.length; i += 2) ctx.lineTo(path[i]!, path[i + 1]!);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (showWorldGrid) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        drawWorldGrid(ctx, minX, minY, maxX, maxY, scale);
        ctx.restore();
      }

      const liveValues = Object.values(state.liveStrokes);
      if (liveValues.length > 0) {
        const visibleLive = cullStrokes(liveValues, view);
        for (let i = 0; i < visibleLive.length; i++) {
          const ls = visibleLive[i];
          if (ls && !ls.anchor) drawStroke(ctx, ls, inkColor);
        }
      }
      if (path.length >= 2) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = inkColor;
        ctx.lineWidth = 1 / scale;
        ctx.beginPath();
        ctx.arc(path[path.length - 2]!, path[path.length - 1]!, eraserRadius, 0, Math.PI * 2);
        ctx.stroke();
      }

      performance.mark('board-draw-end');
      performance.measure('board-draw', 'board-draw-start', 'board-draw-end');
    };

    const unsub = store.subscribe(() => {
      isDirty = true;
    });

    const parent = canvas.parentElement;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        store.getState().setViewport(width, height);
        isDirty = true;
      }
    });

    if (parent) {
      ro.observe(parent);
      const rect = parent.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        store.getState().setViewport(rect.width, rect.height);
      }
    }

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      unsub();
      ro.disconnect();
      themeObserver.disconnect();
    };
  }, [store, objectLayerRef, showWorldGrid]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="stroke-canvas"
      className="w-full h-full block"
    />
  );
};
