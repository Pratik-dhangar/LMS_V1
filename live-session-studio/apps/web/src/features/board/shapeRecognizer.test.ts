import { expect, it } from 'vitest';
import { constrainLine, recognizeShape, resamplePoints } from './shapeRecognizer';

it('cleans a noisy circle into an exact ellipse', () => {
  const pts = Array.from({ length: 81 }, (_, i) => {
    const angle = i / 80 * Math.PI * 2, noise = 1 + Math.sin(i * 7) * .025;
    return [200 + 80 * Math.cos(angle) * noise, 200 + 80 * Math.sin(angle) * noise];
  }).flat();
  const result = recognizeShape(pts)!;
  expect(result.kind).toBe('ellipse');
  expect(result.pts.length).toBe(130);
  expect(result.pts[0]).toBeCloseTo(result.pts[128]!);
});
it('recognizes noisy rectangles and triangles', () => {
  for (const [kind, corners] of [
    ['rectangle', [0, 0, 120, 0, 120, 80, 0, 80, 0, 0]],
    ['triangle', [60, 0, 120, 100, 0, 100, 60, 0]],
  ] as const) {
    const sampled = resamplePoints(corners, 81).map((n, i) => n + Math.sin(i * 13) * .6);
    expect(recognizeShape(sampled)?.kind).toBe(kind);
  }
});
it('straightens a wobbly line and snaps Shift lines to 15 degrees', () => {
  expect(recognizeShape([0, 0, 30, 1, 60, -1, 100, 0])).toEqual({ kind: 'line', pts: [0, 0, 100, 0] });
  const end = constrainLine({ x: 0, y: 0 }, { x: 100, y: 29 });
  expect(Math.atan2(end.y, end.x) * 180 / Math.PI).toBeCloseTo(15);
});
it('rejects spirals and tiny taps', () => {
  const spiral = Array.from({ length: 101 }, (_, i) => {
    const angle = i / 100 * Math.PI * 4, radius = 80 * (1 - i / 110);
    return [100 + radius * Math.cos(angle), 100 + radius * Math.sin(angle)];
  }).flat();
  expect(recognizeShape(spiral)).toBeNull();
  expect(recognizeShape([0, 0, 1, 1, 2, 0, 0, 0])).toBeNull();
});
