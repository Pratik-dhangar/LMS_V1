import type { BoardStroke } from './replica';

type Interval = readonly [number, number];
type Sweep = { x: number; y: number; endX: number; endY: number; ux: number; uy: number; length: number };

function withinRange(value: number, step: number, min: number, max: number): Interval | null {
  if (step === 0) return value >= min && value <= max ? [0, 1] : null;
  const a = (min - value) / step;
  const b = (max - value) / step;
  return [Math.min(a, b), Math.max(a, b)];
}

function circleInterval(x: number, y: number, dx: number, dy: number, radius: number): Interval | null {
  const lengthSq = dx * dx + dy * dy;
  const center = -(x * dx + y * dy) / lengthSq;
  const spare = radius ** 2 - (x + center * dx) ** 2 - (y + center * dy) ** 2;
  if (spare <= 0) return null;
  const half = Math.sqrt(spare / lengthSq);
  return [center - half, center + half];
}

function removedRanges(
  ax: number, ay: number, bx: number, by: number, sweeps: readonly Sweep[], radius: number,
): Interval[] {
  const dx = bx - ax;
  const dy = by - ay;
  const ranges: Interval[] = [];
  const add = (interval: Interval | null) => {
    if (!interval) return;
    const from = Math.max(0, interval[0]);
    const to = Math.min(1, interval[1]);
    if (from < to) ranges.push([from, to]);
  };
  for (const sweep of sweeps) {
    if (Math.max(ax, bx) < Math.min(sweep.x, sweep.endX) - radius
      || Math.min(ax, bx) > Math.max(sweep.x, sweep.endX) + radius
      || Math.max(ay, by) < Math.min(sweep.y, sweep.endY) - radius
      || Math.min(ay, by) > Math.max(sweep.y, sweep.endY) + radius) continue;

    const x = ax - sweep.x;
    const y = ay - sweep.y;
    if (dx === 0 && dy === 0) {
      const along = Math.max(0, Math.min(sweep.length, x * sweep.ux + y * sweep.uy));
      if ((x - along * sweep.ux) ** 2 + (y - along * sweep.uy) ** 2 <= radius ** 2) return [[0, 1]];
      continue;
    }
    add(circleInterval(x, y, dx, dy, radius));
    if (sweep.length === 0) continue;
    add(circleInterval(ax - sweep.endX, ay - sweep.endY, dx, dy, radius));
    const along = withinRange(x * sweep.ux + y * sweep.uy, dx * sweep.ux + dy * sweep.uy, 0, sweep.length);
    const across = withinRange(y * sweep.ux - x * sweep.uy, dy * sweep.ux - dx * sweep.uy, -radius, radius);
    if (along && across) add([Math.max(along[0], across[0]), Math.min(along[1], across[1])]);
  }
  return ranges.sort(([a], [b]) => a - b);
}

/** Clips the centerline against the swept eraser, leaving room for the pen's round caps. */
export function clipStrokes(path: readonly number[], strokes: readonly BoardStroke[], radius: number) {
  const result = new Map<string, number[][]>();
  if (path.length < 2) return result;
  const sweeps: Sweep[] = [];
  for (let index = 0; index < Math.max(2, path.length - 2); index += 2) {
    const x = path[index]!;
    const y = path[index + 1]!;
    const endX = path[index + 2] ?? x;
    const endY = path[index + 3] ?? y;
    const length = Math.hypot(endX - x, endY - y);
    sweeps.push({ x, y, endX, endY, length, ux: length ? (endX - x) / length : 0, uy: length ? (endY - y) / length : 0 });
  }

  for (const stroke of strokes) {
    const { pts } = stroke;
    if (pts.length < 2) continue;
    const survivors: number[][] = [];
    let current: number[] | undefined;
    let intersected = false;
    for (let index = 0; index < Math.max(2, pts.length - 2); index += 2) {
      const ax = pts[index]!;
      const ay = pts[index + 1]!;
      const bx = pts[index + 2] ?? ax;
      const by = pts[index + 3] ?? ay;
      const append = (start: number, end: number) => {
        if (!current) {
          current = [ax + (bx - ax) * start, ay + (by - ay) * start];
          survivors.push(current);
        }
        current.push(ax + (bx - ax) * end, ay + (by - ay) * end);
      };
      const ranges = removedRanges(ax, ay, bx, by, sweeps, radius + stroke.width / 2);
      let cursor = 0;
      for (const [from, to] of ranges) {
        intersected = true;
        if (from > cursor) append(cursor, from);
        current = undefined;
        cursor = Math.max(cursor, to);
      }
      if (cursor < 1) append(cursor, 1);
    }
    if (intersected) result.set(stroke.id, survivors);
  }
  return result;
}
