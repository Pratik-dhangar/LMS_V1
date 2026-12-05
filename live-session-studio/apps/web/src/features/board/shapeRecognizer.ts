import type { Point } from './camera';

export type RecognizedShape = { kind: 'line' | 'ellipse' | 'rectangle' | 'triangle'; pts: number[] };

export function constrainLine(start: Point, end: Point, step = Math.PI / 12): Point {
  const angle = Math.round(Math.atan2(end.y - start.y, end.x - start.x) / step) * step;
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
}

function distance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Screen-size thresholds avoid snapping taps at any camera zoom. */
export function recognizeShape(pts: readonly number[], scale = 1): RecognizedShape | null {
  if (pts.length < 6) return null;
  const points: Point[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) points.push({ x: pts[i]!, y: pts[i + 1]! });
  const first = points[0]!, last = points[points.length - 1]!;
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  const w = right - left, h = bottom - top, diagonal = Math.hypot(w, h);
  if (diagonal * scale < 18) return null;
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  const chord = Math.hypot(last.x - first.x, last.y - first.y);
  if (chord > diagonal * .75 && length < chord * 1.3 && points.every(p => distance(p, first, last) < diagonal * .065)) {
    return { kind: 'line', pts: [first.x, first.y, last.x, last.y] };
  }
  if (w * scale < 15 || h * scale < 15 || chord > diagonal * .22 || length > 2.8 * (w + h)) return null;
  const candidates: { kind: 'rectangle' | 'triangle'; vertices: Point[] }[] = [
    { kind: 'rectangle', vertices: [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }] },
    { kind: 'triangle', vertices: [{ x: (left + right) / 2, y: top }, { x: right, y: bottom }, { x: left, y: bottom }] },
  ];
  for (const candidate of candidates) {
    const vertices = candidate.vertices;
    const errors = points.map(p => Math.min(...vertices.map((a, i) => distance(p, a, vertices[(i + 1) % vertices.length]!))));
    if (errors.reduce((a, b) => a + b, 0) / points.length < diagonal * .025 && Math.max(...errors) < diagonal * .09 &&
      vertices.every(v => points.some(p => Math.hypot(p.x - v.x, p.y - v.y) < diagonal * .14))) {
      let area = 0;
      for (let i = 1; i < points.length; i++) area += points[i - 1]!.x * points[i]!.y - points[i]!.x * points[i - 1]!.y;
      const ordered = area < 0 ? [...vertices].reverse() : [...vertices];
      const closest = ordered.reduce((best, p, i) => Math.hypot(p.x - first.x, p.y - first.y) <
        Math.hypot(ordered[best]!.x - first.x, ordered[best]!.y - first.y) ? i : best, 0);
      const rotated = [...ordered.slice(closest), ...ordered.slice(0, closest)];
      return { kind: candidate.kind, pts: [...rotated, rotated[0]!].flatMap(p => [p.x, p.y]) };
    }
  }
  const cx = (left + right) / 2, cy = (top + bottom) / 2, rx = w / 2, ry = h / 2;
  const radii = points.map(p => Math.hypot((p.x - cx) / rx, (p.y - cy) / ry));
  // A spiral has interior points even if its bounding box and end points look circular.
  if (radii.some(r => r < .73 || r > 1.25) || radii.reduce((s, r) => s + Math.abs(r - 1), 0) / radii.length > .1) return null;
  const start = Math.atan2((first.y - cy) / ry, (first.x - cx) / rx);
  let turn = 0;
  for (let i = 1; i < points.length; i++) {
    const a = Math.atan2((points[i - 1]!.y - cy) / ry, (points[i - 1]!.x - cx) / rx);
    const b = Math.atan2((points[i]!.y - cy) / ry, (points[i]!.x - cx) / rx);
    turn += Math.atan2(Math.sin(b - a), Math.cos(b - a));
  }
  if (Math.abs(turn) < 5 || Math.abs(turn) > 7.5) return null;
  const clean: number[] = [];
  for (let i = 0; i <= 64; i++) {
    const angle = start + Math.sign(turn) * i / 64 * Math.PI * 2;
    clean.push(cx + rx * Math.cos(angle), cy + ry * Math.sin(angle));
  }
  return { kind: 'ellipse', pts: clean };
}

/** Resample by path distance so the morph does not bunch corners or cross itself. */
export function resamplePoints(pts: readonly number[], count: number): number[] {
  const distances = [0];
  for (let i = 2; i < pts.length; i += 2) distances.push(distances[distances.length - 1]! + Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!));
  const total = distances[distances.length - 1] ?? 0;
  const result: number[] = [];
  let segment = 1;
  for (let i = 0; i < count; i++) {
    const target = total * i / Math.max(1, count - 1);
    while (segment < distances.length - 1 && distances[segment]! < target) segment++;
    const t = (target - (distances[segment - 1] ?? 0)) / ((distances[segment] ?? 0) - (distances[segment - 1] ?? 0) || 1);
    for (let axis = 0; axis < 2; axis++) {
      const a = pts[(segment - 1) * 2 + axis] ?? pts[axis] ?? 0;
      result.push(a + ((pts[segment * 2 + axis] ?? a) - a) * t);
    }
  }
  return result;
}
