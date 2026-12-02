import type { BoardStroke } from './replica';

const ERASER_SCREEN_RADIUS_PX = 12;

function distSqPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  let t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

function segmentsWithinRadius(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  radiusSq: number,
): boolean {
  // Check endpoints against opposite segment + intersection
  if (
    distSqPointToSegment(ax, ay, cx, cy, dx, dy) <= radiusSq ||
    distSqPointToSegment(bx, by, cx, cy, dx, dy) <= radiusSq ||
    distSqPointToSegment(cx, cy, ax, ay, bx, by) <= radiusSq ||
    distSqPointToSegment(dx, dy, ax, ay, bx, by) <= radiusSq
  ) {
    return true;
  }

  // Exact segment-segment intersection check
  const d1x = bx - ax;
  const d1y = by - ay;
  const d2x = dx - cx;
  const d2y = dy - cy;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) > 1e-9) {
    const t = ((cx - ax) * d2y - (cy - ay) * d2x) / denom;
    const u = ((cx - ax) * d1y - (cy - ay) * d1x) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      return true;
    }
  }
  return false;
}

/**
 * Interpolates a polyline path so consecutive samples are at most `maxStep` world units apart.
 */
export function interpolatePath(pathPts: readonly number[], maxStep: number): number[] {
  if (pathPts.length < 4 || maxStep <= 0) return [...pathPts];
  const out: number[] = [pathPts[0] ?? 0, pathPts[1] ?? 0];
  for (let i = 2; i < pathPts.length; i += 2) {
    const ax = out[out.length - 2] ?? 0;
    const ay = out[out.length - 1] ?? 0;
    const bx = pathPts[i] ?? ax;
    const by = pathPts[i + 1] ?? ay;
    const dist = Math.hypot(bx - ax, by - ay);
    if (dist > maxStep) {
      const steps = Math.ceil(dist / maxStep);
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        out.push(ax + (bx - ax) * t, ay + (by - ay) * t);
      }
    }
    out.push(bx, by);
  }
  return out;
}

/**
 * Hit-tests a pointer eraser path in world units against strokes:
 * 1. Interpolates pointer path so samples are at most (radius / 2) apart
 * 2. Bounding-box pre-filter expanded by radius
 * 3. Segment-distance test with radius = 12 / scale + stroke.width / 2
 */
export function hitTestStrokes(
  rawPathPts: readonly number[],
  strokes: readonly BoardStroke[],
  scale: number,
): Set<string> {
  const hit = new Set<string>();
  if (rawPathPts.length < 2 || strokes.length === 0) return hit;

  const safeScale = Math.max(0.01, scale);
  const eraserWorldBase = ERASER_SCREEN_RADIUS_PX / safeScale;
  const pathPts = interpolatePath(rawPathPts, Math.max(0.5, eraserWorldBase / 2));

  let pMinX = Infinity;
  let pMinY = Infinity;
  let pMaxX = -Infinity;
  let pMaxY = -Infinity;
  for (let i = 0; i < pathPts.length; i += 2) {
    const px = pathPts[i] ?? 0;
    const py = pathPts[i + 1] ?? 0;
    if (px < pMinX) pMinX = px;
    if (py < pMinY) pMinY = py;
    if (px > pMaxX) pMaxX = px;
    if (py > pMaxY) pMaxY = py;
  }

  const pathSegments = Math.max(1, Math.floor(pathPts.length / 2) - 1);

  for (const stroke of strokes) {
    const radius = eraserWorldBase + stroke.width / 2;
    const b = stroke.bounds;
    if (
      pMaxX < b.minX - radius ||
      pMinX > b.maxX + radius ||
      pMaxY < b.minY - radius ||
      pMinY > b.maxY + radius
    ) {
      continue;
    }

    const pts = stroke.pts;
    if (pts.length < 2) continue;
    const radiusSq = radius * radius;
    let matched = false;
    const strokeSegments = Math.max(1, Math.floor(pts.length / 2) - 1);

    for (let pi = 0; pi < pathSegments && !matched; pi++) {
      const ax = pathPts[pi * 2] ?? 0;
      const ay = pathPts[pi * 2 + 1] ?? 0;
      const bx = pathPts.length >= (pi + 2) * 2 ? (pathPts[(pi + 1) * 2] ?? ax) : ax;
      const by = pathPts.length >= (pi + 2) * 2 ? (pathPts[(pi + 1) * 2 + 1] ?? ay) : ay;

      for (let si = 0; si < strokeSegments; si++) {
        const cx = pts[si * 2] ?? 0;
        const cy = pts[si * 2 + 1] ?? 0;
        const dx = pts.length >= (si + 2) * 2 ? (pts[(si + 1) * 2] ?? cx) : cx;
        const dy = pts.length >= (si + 2) * 2 ? (pts[(si + 1) * 2 + 1] ?? cy) : cy;

        if (segmentsWithinRadius(ax, ay, bx, by, cx, cy, dx, dy, radiusSq)) {
          matched = true;
          break;
        }
      }
    }

    if (matched) {
      hit.add(stroke.id);
    }
  }

  return hit;
}
