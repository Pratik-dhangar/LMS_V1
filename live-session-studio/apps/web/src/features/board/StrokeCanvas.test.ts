import { expect, it, vi } from 'vitest';
import { drawStroke } from './StrokeCanvas';
import type { BoardStroke } from './boardStore';

it('renders highlighter with 0.35 alpha and flat caps, then restores opaque pen ink', () => {
  const ctx = {
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
    globalAlpha: 1, lineCap: 'round', strokeStyle: '', fillStyle: '', lineWidth: 1,
  } as unknown as CanvasRenderingContext2D;
  const stroke = { id: 'highlight', pts: [10, 20, 100, 20], width: 24, color: '#facc15', tool: 'highlighter' } as BoardStroke;
  drawStroke(ctx, stroke, '#ffffff');
  expect(ctx.globalAlpha).toBe(.35);
  expect(ctx.lineCap).toBe('butt');
  expect(ctx.strokeStyle).toBe('#facc15');
  expect(ctx.lineWidth).toBe(24);
  expect(ctx.stroke).toHaveBeenCalledOnce();
  drawStroke(ctx, { ...stroke, tool: 'pen', color: 'ink', width: 4 }, '#ffffff');
  expect(ctx.globalAlpha).toBe(1);
  expect(ctx.lineCap).toBe('round');
  expect(ctx.strokeStyle).toBe('#ffffff');
});
