import { act, cleanup, renderHook } from '@testing-library/react';
import type { PointerEvent } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBoardStore } from './boardStore';
import { usePointerRouter } from './usePointerRouter';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function harness(role: 'trainer' | 'learner' = 'trainer') {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  const element = document.createElement('div');
  const store = createBoardStore({ withDemoObjects: false, width: 600, height: 400, role });
  store.getState().setCamera({ scale: 1, tx: 0, ty: 0 });
  const send = vi.fn();
  const hook = renderHook(() => usePointerRouter(store, { current: element }, { send }));
  const event = (x: number, y: number, type = 'pointermove') => ({ clientX: x, clientY: y, pointerId: 1,
    target: element, currentTarget: element, button: 0, buttons: 1, detail: 1, type } as unknown as PointerEvent<HTMLDivElement>);
  const circle = () => {
    act(() => hook.result.current.onPointerDown(event(180, 150, 'pointerdown')));
    for (let i = 1; i <= 48; i++) {
      const angle = i / 48 * Math.PI * 2;
      act(() => hook.result.current.onPointerMove(event(100 + 80 * Math.cos(angle), 150 + 80 * Math.sin(angle))));
    }
  };
  return { ...hook, store, send, event, circle };
}

it('waits 450ms, morphs over 120ms, and commits clean points even if released during the morph', () => {
  const h = harness(); h.circle();
  act(() => vi.advanceTimersByTime(449));
  expect(Object.values(h.store.getState().liveStrokes)[0]!.pts).toHaveLength(98);
  act(() => vi.advanceTimersByTime(49));
  expect(Object.values(h.store.getState().liveStrokes)[0]!.pts).toHaveLength(130);
  expect(h.send.mock.calls.some(call => call[1] === 'stroke_commit')).toBe(false);
  act(() => h.result.current.onPointerUp(h.event(180, 150, 'pointerup')));
  const committed = h.send.mock.calls.find(call => call[1] === 'stroke_commit')![2].pts as number[];
  expect(committed).toHaveLength(130);
  expect(committed[0]).toBeCloseTo(committed[128]!);
  expect(h.store.getState().strokes[0]!.pts).toEqual(committed);
});

it('restarts the pause on movement and cancels pending snapping when learner drawing permission is revoked', () => {
  const h = harness('learner'); h.circle();
  act(() => vi.advanceTimersByTime(449));
  act(() => h.result.current.onPointerMove(h.event(182, 150)));
  act(() => vi.advanceTimersByTime(200));
  expect(Object.values(h.store.getState().liveStrokes)[0]!.pts).toHaveLength(100);
  act(() => h.store.getState().setToolAccess({ draw: false }));
  act(() => vi.advanceTimersByTime(1000));
  act(() => h.result.current.onPointerUp(h.event(182, 150, 'pointerup')));
  expect(h.store.getState().liveStrokes).toEqual({});
  expect(h.store.getState().strokes).toHaveLength(0);
  expect(h.send.mock.calls.some(call => call[1] === 'stroke_commit')).toBe(false);
});
