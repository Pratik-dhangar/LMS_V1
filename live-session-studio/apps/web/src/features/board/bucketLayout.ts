import type { BoardObject, BucketObj, ViewRect } from '@live-session-studio/protocol';

export const BUCKET_COLORS = [
  '#3b82f6', // Blue
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#ef4444', // Red
  '#8b5cf6', // Violet
  '#ec4899', // Pink
] as const;

export const BUCKET_RIM_HEIGHT = 36;
export const BUCKET_MIN_CELL_SIZE = 18;
export const BUCKET_DEFAULT_WIDTH = 260;
export const BUCKET_DEFAULT_HEIGHT = 220;

export interface WorldRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BucketItemPlacement {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BucketLayoutResult {
  cellSize: number;
  placements: BucketItemPlacement[];
}

export function rectsOverlap(a: WorldRect, b: WorldRect): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

/**
 * Computes grid layout inside a bucket:
 * - Fills from bottom-left, row by row upward
 * - Uses the largest square cell size (capped at 42% of bucket width, min 18 world units)
 *   for which all items fit inside ~80% of bucket width and (height - rim)
 * - If items still do not fit at 18 world units, keeps 18 and allows overflow.
 */
export function computeBucketLayout(
  bucket: BucketObj,
  items: readonly BoardObject[],
): BucketLayoutResult {
  if (items.length === 0) {
    return { cellSize: Math.max(BUCKET_MIN_CELL_SIZE, Math.floor(bucket.w * 0.35)), placements: [] };
  }

  const innerWidth = Math.max(BUCKET_MIN_CELL_SIZE, bucket.w * 0.8);
  const innerHeight = Math.max(BUCKET_MIN_CELL_SIZE, bucket.h - BUCKET_RIM_HEIGHT - 12);
  const innerLeft = bucket.x + (bucket.w - innerWidth) / 2;
  const innerBottom = bucket.y + bucket.h - 8;
  const gap = 6;

  const maxCell = Math.max(BUCKET_MIN_CELL_SIZE, Math.floor(bucket.w * 0.42));
  let chosenCell = BUCKET_MIN_CELL_SIZE;

  for (let size = maxCell; size >= BUCKET_MIN_CELL_SIZE; size -= 2) {
    const cols = Math.max(1, Math.floor((innerWidth + gap) / (size + gap)));
    const rows = Math.max(1, Math.floor((innerHeight + gap) / (size + gap)));
    if (cols * rows >= items.length) {
      chosenCell = size;
      break;
    }
  }

  const cols = Math.max(1, Math.floor((innerWidth + gap) / (chosenCell + gap)));
  const placements: BucketItemPlacement[] = items.map((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = innerLeft + col * (chosenCell + gap);
    const y = innerBottom - chosenCell - row * (chosenCell + gap);
    return {
      id: item.id,
      x,
      y,
      w: chosenCell,
      h: chosenCell,
    };
  });

  return { cellSize: chosenCell, placements };
}

/**
 * Finds the first non-overlapping spot inside the current visible world rectangle
 * by scanning left-to-right, top-to-bottom with a gap.
 */
export function findFirstFreeBucketSpot(
  view: ViewRect,
  existingBuckets: readonly BucketObj[],
  width = BUCKET_DEFAULT_WIDTH,
  height = BUCKET_DEFAULT_HEIGHT,
  gap = 20,
): { x: number; y: number } {
  const minX = view.cx - view.w / 2 + gap;
  const maxX = view.cx + view.w / 2 - width - gap;
  const minY = view.cy - view.h / 2 + gap;
  const maxY = view.cy + view.h / 2 - height - gap;
  const step = 24;

  for (let y = minY; y <= Math.max(minY, maxY); y += step) {
    for (let x = minX; x <= Math.max(minX, maxX); x += step) {
      const candidate: WorldRect = {
        x: x - gap / 2,
        y: y - gap / 2,
        w: width + gap,
        h: height + gap,
      };
      const overlaps = existingBuckets.some((b) => rectsOverlap(candidate, b));
      if (!overlaps) {
        return { x: Math.round(x), y: Math.round(y) };
      }
    }
  }

  // Fallback below all existing buckets
  const lowestBottom = existingBuckets.reduce((acc, b) => Math.max(acc, b.y + b.h), minY);
  return { x: Math.round(minX), y: Math.round(lowestBottom + gap) };
}

/**
 * Clamps a bucket move so it stops at the edge of any other bucket instead of overlapping.
 */
export function clampBucketMove(
  movingId: string,
  targetX: number,
  targetY: number,
  w: number,
  h: number,
  prevX: number,
  prevY: number,
  buckets: readonly BucketObj[],
): { x: number; y: number } {
  const others = buckets.filter((b) => b.id !== movingId);
  let x = targetX;
  let y = targetY;

  for (const other of others) {
    if (rectsOverlap({ x, y: prevY, w, h }, other)) {
      if (prevX + w <= other.x) {
        x = Math.min(x, other.x - w);
      } else if (prevX >= other.x + other.w) {
        x = Math.max(x, other.x + other.w);
      } else {
        x = prevX;
      }
    }
  }

  for (const other of others) {
    if (rectsOverlap({ x, y, w, h }, other)) {
      if (prevY + h <= other.y) {
        y = Math.min(y, other.y - h);
      } else if (prevY >= other.y + other.h) {
        y = Math.max(y, other.y + other.h);
      } else {
        y = prevY;
      }
    }
  }

  return { x, y };
}

/**
 * Clamps a bucket resize so it stops at the edge of any other bucket instead of overlapping.
 */
export function clampBucketResize(
  bucketId: string,
  x: number,
  y: number,
  targetW: number,
  targetH: number,
  minW: number,
  minH: number,
  buckets: readonly BucketObj[],
): { w: number; h: number } {
  const others = buckets.filter((b) => b.id !== bucketId);
  let w = Math.max(minW, targetW);
  let h = Math.max(minH, targetH);

  for (const other of others) {
    if (rectsOverlap({ x, y, w, h }, other)) {
      // If horizontal overlap began because w grew into other.x
      if (x < other.x && x + w > other.x && y < other.y + other.h && y + h > other.y) {
        const clampedW = other.x - x;
        if (clampedW >= minW) {
          w = Math.min(w, clampedW);
        }
      }
      // If vertical overlap began because h grew into other.y
      if (rectsOverlap({ x, y, w, h }, other) && y < other.y && y + h > other.y) {
        const clampedH = other.y - y;
        if (clampedH >= minH) {
          h = Math.min(h, clampedH);
        }
      }
    }
  }

  return { w, h };
}

/**
 * Returns the topmost bucket whose rectangle contains (cx, cy), or null.
 */
export function findContainingBucket(
  cx: number,
  cy: number,
  buckets: readonly BucketObj[],
): BucketObj | null {
  let match: BucketObj | null = null;
  for (const b of buckets) {
    if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) {
      if (!match || b.z >= match.z) {
        match = b;
      }
    }
  }
  return match;
}

export function findCollectionBucket(
  pointer: { x: number; y: number },
  item: { x: number; y: number; w: number; h: number },
  buckets: readonly BucketObj[],
): BucketObj | null {
  const underPointer = findContainingBucket(pointer.x, pointer.y, buckets);
  if (underPointer) return underPointer;
  const underCenter = findContainingBucket(item.x + item.w / 2, item.y + item.h / 2, buckets);
  if (underCenter) return underCenter;

  let match: BucketObj | null = null;
  let bestOverlap = 0.15;
  for (const bucket of buckets) {
    const width = Math.min(item.x + item.w, bucket.x + bucket.w) - Math.max(item.x, bucket.x);
    const height = Math.min(item.y + item.h, bucket.y + bucket.h) - Math.max(item.y, bucket.y);
    if (width <= 0 || height <= 0) continue;
    const overlap = (width * height) / Math.min(item.w * item.h, bucket.w * bucket.h);
    if (overlap > bestOverlap || (overlap === bestOverlap && (!match || bucket.z > match.z))) {
      bestOverlap = overlap;
      match = bucket;
    }
  }
  return match;
}

/**
 * Computes world positions next to a deleted bucket for releasing its contained items.
 */
export function computeReleasedPositions(
  bucket: BucketObj,
  items: readonly BoardObject[],
): Array<{ id: string; x: number; y: number }> {
  const gap = 16;
  const startX = bucket.x + bucket.w + gap;
  let curY = bucket.y;
  return items.map((item) => {
    const pos = { id: item.id, x: startX, y: curY };
    curY += Math.max(48, item.h) + gap;
    return pos;
  });
}
