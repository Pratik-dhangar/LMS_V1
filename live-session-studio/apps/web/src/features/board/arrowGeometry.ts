import type { ArrowObj } from '@live-session-studio/protocol';
import type { Point } from './camera';

export function arrowEndpoints(arrow: ArrowObj): [Point, Point] {
  const right = arrow.dir === 'tr-bl' || arrow.dir === 'br-tl';
  const bottom = arrow.dir === 'br-tl' || arrow.dir === 'bl-tr';
  return [{ x: arrow.x + (right ? arrow.w : 0), y: arrow.y + (bottom ? arrow.h : 0) },
    { x: arrow.x + (right ? 0 : arrow.w), y: arrow.y + (bottom ? 0 : arrow.h) }];
}

export function arrowFromEndpoints(a: Point, b: Point): Pick<ArrowObj, 'x' | 'y' | 'w' | 'h' | 'dir'> {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(1, Math.abs(b.x - a.x)), h: Math.max(1, Math.abs(b.y - a.y)),
    dir: a.y <= b.y ? a.x <= b.x ? 'tl-br' : 'tr-bl' : a.x <= b.x ? 'bl-tr' : 'br-tl' };
}
