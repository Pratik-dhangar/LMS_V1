import type { ViewRect } from '@live-session-studio/protocol';

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 5.0;

export interface Camera {
  scale: number;
  tx: number;
  ty: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1.0;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

export function fit(view: ViewRect, W: number, H: number): Camera {
  const safeW = Math.max(1, W);
  const safeH = Math.max(1, H);
  const viewW = Math.max(1e-6, view.w);
  const viewH = Math.max(1e-6, view.h);
  const scale = clampScale(Math.min(safeW / viewW, safeH / viewH));
  const tx = safeW / 2 - view.cx * scale;
  const ty = safeH / 2 - view.cy * scale;
  return { scale, tx, ty };
}

export function toView(cam: Camera, W: number, H: number): ViewRect {
  const scale = clampScale(cam.scale);
  return {
    cx: (W / 2 - cam.tx) / scale,
    cy: (H / 2 - cam.ty) / scale,
    w: W / scale,
    h: H / scale,
  };
}

export function zoomAt(cam: Camera, px: number, py: number, factor: number): Camera {
  const nextScale = clampScale(cam.scale * factor);
  const k = nextScale / cam.scale;
  return {
    scale: nextScale,
    tx: px - (px - cam.tx) * k,
    ty: py - (py - cam.ty) * k,
  };
}

export function panBy(cam: Camera, dx: number, dy: number): Camera {
  return {
    scale: cam.scale,
    tx: cam.tx + dx,
    ty: cam.ty + dy,
  };
}

export function worldToScreen(cam: Camera, wx: number, wy: number): Point {
  return {
    x: wx * cam.scale + cam.tx,
    y: wy * cam.scale + cam.ty,
  };
}

export function screenToWorld(cam: Camera, sx: number, sy: number): Point {
  return {
    x: (sx - cam.tx) / cam.scale,
    y: (sy - cam.ty) / cam.scale,
  };
}

export function computeStrokeBounds(pts: readonly number[], width: number): BBox {
  if (pts.length < 2) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i] ?? 0;
    const y = pts[i + 1] ?? 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const pad = Math.max(0, width) * 0.5;
  return {
    minX: minX - pad,
    minY: minY - pad,
    maxX: maxX + pad,
    maxY: maxY + pad,
  };
}

export function viewToBounds(view: ViewRect): BBox {
  const hw = view.w * 0.5;
  const hh = view.h * 0.5;
  return {
    minX: view.cx - hw,
    minY: view.cy - hh,
    maxX: view.cx + hw,
    maxY: view.cy + hh,
  };
}

export function boundsIntersect(a: BBox, b: BBox): boolean {
  return !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);
}

export function cullStrokes<
  T extends { pts: readonly number[]; width: number; bounds?: BBox },
>(strokes: readonly T[], view: ViewRect): T[] {
  const viewBounds = viewToBounds(view);
  const visible: T[] = [];
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (!s) continue;
    const b = s.bounds ?? computeStrokeBounds(s.pts, s.width);
    if (boundsIntersect(b, viewBounds)) {
      visible.push(s);
    }
  }
  return visible;
}
