/** Matches server canonicalization so the author and peer keep the same ink. */
export function isCleanEllipse(pts: readonly number[]): boolean {
  if (pts.length !== 130) return false;
  const cx = (pts[0]! + pts[64]!) / 2, cy = (pts[1]! + pts[65]!) / 2;
  const rx = Math.hypot(pts[0]! - cx, pts[32]! - cx), ry = Math.hypot(pts[1]! - cy, pts[33]! - cy);
  if (rx < .1 || ry < .1 || Math.hypot(pts[0]! - pts[128]!, pts[1]! - pts[129]!) > .02) return false;
  for (let i = 0; i < pts.length; i += 2) {
    if (Math.abs(Math.hypot((pts[i]! - cx) / rx, (pts[i + 1]! - cy) / ry) - 1) * Math.min(rx, ry) > .02) return false;
  }
  return true;
}

export function canonicalStrokePoints(pts: readonly number[], width: number): number[] {
  const round = (values: readonly number[]) => values.map(n => Math.round(n * 100) / 100);
  if (pts.length <= 4 || isCleanEllipse(pts)) return round(pts);
  // Iterative RDP avoids a deep call stack on long freehand strokes.
  const count = Math.floor(pts.length / 2), retained = new Set([0, count - 1]);
  const stack: [number, number][] = [[0, count - 1]];
  const epsilon = Math.max(0, width * .25);
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const ax = pts[first * 2]!, ay = pts[first * 2 + 1]!, dx = pts[last * 2]! - ax, dy = pts[last * 2 + 1]! - ay;
    let maxDistance = -1, furthest = first;
    for (let i = first + 1; i < last; i++) {
      const x = pts[i * 2]!, y = pts[i * 2 + 1]!;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (distance > maxDistance) { maxDistance = distance; furthest = i; }
    }
    if (maxDistance > epsilon) { retained.add(furthest); stack.push([first, furthest], [furthest, last]); }
  }
  return round([...retained].sort((a, b) => a - b).flatMap(i => [pts[i * 2]!, pts[i * 2 + 1]!]));
}
