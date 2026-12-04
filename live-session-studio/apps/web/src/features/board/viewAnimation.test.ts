import { afterEach, describe, expect, it, vi } from 'vitest';
import { animateCamera, easeView } from './viewAnimation';
import { createBoardStore } from './boardStore';
import { ViewSyncController } from './viewSync';
import { toView } from './camera';

afterEach(() => vi.unstubAllGlobals());

function frames() {
  let callback: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { callback = fn; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const start = performance.now();
  return (offset: number) => callback?.(start + offset);
}

describe('programmatic view animation', () => {
  it('uses easing, supports cancellation, and sends only the final smooth view', () => {
    const frame = frames();
    const store = createBoardStore({ withDemoObjects: false, width: 1000, height: 500 });
    const send = vi.fn();
    const sync = new ViewSyncController({ store, role: 'trainer', send });
    sync.animateToView({ cx: 500, cy: 200, w: 500, h: 250 });
    frame(125);
    expect(send).not.toHaveBeenCalled();
    expect(easeView(.5)).toBeCloseTo(.875);
    frame(260);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1]).toBe('view_update');
    expect(send.mock.calls[0]?.[2]).toMatchObject({ cx: 500, cy: 200, smooth: true, w: 500, h: 250 });
    const complete = vi.fn();
    const cancel = animateCamera(store, { scale: 1, tx: 0, ty: 0 }, 250, complete);
    cancel(); frame(600);
    expect(complete).not.toHaveBeenCalled();
    sync.dispose();
  });
  it('forces a free learner view with a 300ms transition and reduces motion immediately', () => {
    const frame = frames();
    const store = createBoardStore({ role: 'learner', withDemoObjects: false, width: 1000, height: 500 });
    store.getState().setLearnerMovedAway(true);
    const sync = new ViewSyncController({ store, role: 'learner', send: vi.fn() });
    sync.handleIncoming({ v: 1, type: 'view_update', from: 'trainer', ts: 0,
      payload: { cx: 100, cy: 200, w: 500, h: 250, vc: 50, force: true, smooth: true } });
    frame(150);
    expect(store.getState().camera.scale).toBeLessThan(2);
    frame(310);
    expect(toView(store.getState().camera, 1000, 500)).toMatchObject({ cx: 100, cy: 200, w: 500, h: 250 });
    expect(store.getState().learnerMovedAway).toBe(false);
    expect(store.getState().toastMessage).toContain('trainer');
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    sync.animateToView({ cx: 0, cy: 0, w: 1000, h: 500 });
    expect(store.getState().camera.scale).toBe(1);
    sync.dispose();
  });
});
