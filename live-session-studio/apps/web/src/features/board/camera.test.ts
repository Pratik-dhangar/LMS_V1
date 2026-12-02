import { describe, it, expect } from 'vitest';
import {
  clampScale,
  cullStrokes,
  fit,
  MAX_SCALE,
  MIN_SCALE,
  panBy,
  screenToWorld,
  toView,
  worldToScreen,
  zoomAt,
  type Camera,
} from './camera';

describe('camera math', () => {
  it('round-trips fit(toView(cam)) back to cam on the same viewport', () => {
    const W = 1440;
    const H = 900;
    const cam: Camera = { scale: 1.75, tx: 312.5, ty: -140.25 };
    const view = toView(cam, W, H);
    const roundTripped = fit(view, W, H);

    expect(roundTripped.scale).toBeCloseTo(cam.scale, 6);
    expect(roundTripped.tx).toBeCloseTo(cam.tx, 6);
    expect(roundTripped.ty).toBeCloseTo(cam.ty, 6);
  });

  it.each([
    [1440, 900],
    [1024, 768],
    [844, 390],
    [390, 844],
  ])('maps view centre to viewport centre for %ix%i', (W, H) => {
    const view = { cx: 250, cy: -120, w: 1200, h: 800 };
    const cam = fit(view, W, H);
    const screenCenter = worldToScreen(cam, view.cx, view.cy);

    expect(screenCenter.x).toBeCloseTo(W / 2, 6);
    expect(screenCenter.y).toBeCloseTo(H / 2, 6);
  });

  it('zoomAt keeps the world point under the cursor fixed', () => {
    const cam: Camera = { scale: 1.2, tx: 100, ty: 50 };
    const cursorX = 480;
    const cursorY = 310;

    const worldBefore = screenToWorld(cam, cursorX, cursorY);
    const zoomed = zoomAt(cam, cursorX, cursorY, 1.8);
    const worldAfter = screenToWorld(zoomed, cursorX, cursorY);

    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 6);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 6);
  });

  it('clamps scale at both MIN_SCALE and MAX_SCALE limits', () => {
    expect(clampScale(0.001)).toBe(MIN_SCALE);
    expect(clampScale(100)).toBe(MAX_SCALE);

    const cam: Camera = { scale: 1.0, tx: 0, ty: 0 };
    const zoomedOut = zoomAt(cam, 500, 400, 0.0001);
    expect(zoomedOut.scale).toBe(MIN_SCALE);

    const zoomedIn = zoomAt(cam, 500, 400, 1000);
    expect(zoomedIn.scale).toBe(MAX_SCALE);
  });

  it('panBy shifts tx and ty without changing scale', () => {
    const cam: Camera = { scale: 2.0, tx: 10, ty: 20 };
    const panned = panBy(cam, -30, 45);
    expect(panned).toEqual({ scale: 2.0, tx: -20, ty: 65 });
  });
});

describe('stroke culling', () => {
  it('returns only strokes whose bounds intersect the visible view', () => {
    const view = { cx: 0, cy: 0, w: 200, h: 200 }; // [-100..100, -100..100]
    const strokes = [
      { id: 'inside', pts: [-20, -20, 20, 20], width: 4 },
      { id: 'edge_touch', pts: [101, 0, 150, 0], width: 4 }, // pad=2 => minX=99 <= 100 -> intersects
      { id: 'outside_right', pts: [200, 0, 300, 0], width: 4 },
      { id: 'outside_top', pts: [0, -300, 0, -150], width: 4 },
      { id: 'spanning', pts: [-500, 0, 500, 0], width: 2 },
    ];

    const visibleIds = cullStrokes(strokes, view).map((s) => s.id);
    expect(visibleIds).toEqual(['inside', 'edge_touch', 'spanning']);
  });

  it('includes a thick stroke whose centerline is just outside the view edge due to width/2 padding', () => {
    const view = { cx: 0, cy: 0, w: 200, h: 200 }; // [-100..100, -100..100]
    const thickOutside = { id: 'thick_near_edge', pts: [108, -10, 108, 10], width: 20 }; // minX = 108 - 10 = 98 <= 100
    const thinOutside = { id: 'thin_outside', pts: [108, -10, 108, 10], width: 2 }; // minX = 108 - 1 = 107 > 100

    const visibleIds = cullStrokes([thickOutside, thinOutside], view).map((s) => s.id);
    expect(visibleIds).toEqual(['thick_near_edge']);
  });
});

describe('resize stability', () => {
  it('keeps the world point at view centre within 1 px when resizing 844x390 -> 700x390 -> 844x390', async () => {
    const { createBoardStore } = await import('./boardStore');
    const store = createBoardStore({ width: 844, height: 390, role: 'learner' });
    store.getState().panBy(-120, 85);
    store.getState().zoomAt(422, 195, 1.4);

    const beforeView = toView(store.getState().camera, 844, 390);

    store.getState().setViewport(700, 390);
    const midView = toView(store.getState().camera, 700, 390);
    expect(Math.abs(midView.cx - beforeView.cx)).toBeLessThan(1);
    expect(Math.abs(midView.cy - beforeView.cy)).toBeLessThan(1);

    store.getState().setViewport(844, 390);
    const afterView = toView(store.getState().camera, 844, 390);
    expect(Math.abs(afterView.cx - beforeView.cx)).toBeLessThan(1);
    expect(Math.abs(afterView.cy - beforeView.cy)).toBeLessThan(1);
  });
});
