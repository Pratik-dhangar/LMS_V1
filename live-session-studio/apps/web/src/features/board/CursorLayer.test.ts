import { expect, it } from 'vitest';
import { interpolateCursor } from './CursorLayer';

it('interpolates presence toward its receiver-camera target and clamps idle frames', () => {
  expect(interpolateCursor({ x: 0, y: 10 }, { x: 100, y: 50 }, 35)).toEqual({ x: 50, y: 30 });
  expect(interpolateCursor({ x: 0, y: 10 }, { x: 100, y: 50 }, 200)).toEqual({ x: 100, y: 50 });
});
