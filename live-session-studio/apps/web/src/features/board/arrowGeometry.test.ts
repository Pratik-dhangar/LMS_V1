import { expect, it } from 'vitest';
import type { ArrowObj } from '@live-session-studio/protocol';
import { arrowEndpoints, arrowFromEndpoints } from './arrowGeometry';

it('round-trips every arrow direction and keeps the fixed endpoint when crossing over it', () => {
  for (const dir of ['tl-br', 'tr-bl', 'br-tl', 'bl-tr'] as const) {
    const original = { x: 20, y: 40, w: 80, h: 60, dir } as ArrowObj;
    const [a, b] = arrowEndpoints(original);
    expect(arrowFromEndpoints(a, b)).toEqual({ x: 20, y: 40, w: 80, h: 60, dir });
    const moved = { x: b.x - 50, y: b.y + 30 };
    const result = arrowFromEndpoints(moved, b);
    const ends = arrowEndpoints(result as ArrowObj);
    expect(ends[0]).toEqual(moved);
    expect(ends[1]).toEqual(b);
  }
});
