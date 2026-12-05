import { expect, it } from 'vitest';
import { canonicalStrokePoints, isCleanEllipse } from './strokePoints';

it('preserves a clean ellipse through rounding and repeated server-equivalent canonicalization', () => {
  const pts = Array.from({ length: 65 }, (_, i) => [120 + Math.cos(i / 64 * Math.PI * 2 + .3) * 80,
    90 + Math.sin(i / 64 * Math.PI * 2 + .3) * 45]).flat();
  const result = canonicalStrokePoints(pts, 4);
  expect(isCleanEllipse(result)).toBe(true);
  expect(result).toHaveLength(130);
  expect(canonicalStrokePoints(result, 4)).toEqual(result);
  const noisy = pts.map((n, i) => n + Math.sin(i) * 2);
  expect(isCleanEllipse(noisy)).toBe(false);
});

it('uses width-based RDP and two decimal rounding for freehand ink', () => {
  expect(canonicalStrokePoints([.123, .234, 20, .2, 50, -.1, 100.123, .234], 4)).toEqual([.12, .23, 100.12, .23]);
  expect(canonicalStrokePoints([0, 0, 20, 0, 20, 30, 50, 30], 2)).toEqual([0, 0, 20, 0, 20, 30, 50, 30]);
});
