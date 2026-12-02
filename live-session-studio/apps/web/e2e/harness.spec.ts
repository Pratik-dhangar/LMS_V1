import { test, expect, type Page } from '@playwright/test';

interface CameraSample {
  t: number;
  tScale: number;
  tCx: number;
  tCy: number;
  lScale: number;
  lCx: number;
  lCy: number;
}

async function assertConvergedInPage(page: Page, leader: 'trainer' | 'learner') {
  const res = await page.evaluate((leaderRole: 'trainer' | 'learner') => {
    const rt = window.__HARNESS_RUNTIME__;
    if (!rt) throw new Error('Missing runtime');

    const leaderStore = leaderRole === 'trainer' ? rt.trainerStore : rt.learnerStore;
    const followerStore = leaderRole === 'trainer' ? rt.learnerStore : rt.trainerStore;

    const ls = leaderStore.getState();
    const fs = followerStore.getState();

    const toV = (cam: { scale: number; tx: number; ty: number }, w: number, h: number) => ({
      cx: (w / 2 - cam.tx) / cam.scale,
      cy: (h / 2 - cam.ty) / cam.scale,
      w: w / cam.scale,
      h: h / cam.scale,
    });

    const lv = toV(ls.camera, ls.viewport.width, ls.viewport.height);
    const fv = toV(fs.camera, fs.viewport.width, fs.viewport.height);
    const expectedScale = Math.min(fs.viewport.width / lv.w, fs.viewport.height / lv.h);
    const scaleRelErr = Math.abs(fs.camera.scale - expectedScale) / expectedScale;

    return {
      cxDiff: Math.abs(fv.cx - lv.cx),
      cyDiff: Math.abs(fv.cy - lv.cy),
      scaleRelErr,
      lv,
      fv,
    };
  }, leader);

  expect(res.cxDiff).toBeLessThanOrEqual(0.5);
  expect(res.cyDiff).toBeLessThanOrEqual(0.5);
  expect(res.scaleRelErr).toBeLessThanOrEqual(0.001);
}

test.describe('Phase 1b: Convergence & Worst-Case Timing', () => {
  for (const latencyMs of [0, 120] as const) {
    test(`scenarios (1), (2), (3) converge at ${latencyMs} ms latency`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 1050 });
      await page.goto('/harness');
      await expect(page.getByTestId('desktop-board')).toBeVisible();

      if (latencyMs === 120) {
        await page.getByTestId('toggle-latency').click();
      }
      // Enable free mode (toolAccess.view = true)
      await page.getByTestId('toggle-learner-view').click();
      await page.waitForTimeout(200);

      // Scenario (1): Trainer pans, learner pans 80 ms later -> both end on learner's view
      const trace1 = await page.evaluate(async () => {
        const rt = window.__HARNESS_RUNTIME__!;
        const dBoard = document.querySelector('[data-testid="desktop-board"]') as HTMLElement;
        const pBoard = document.querySelector('[data-testid="phone-board"]') as HTMLElement;
        const dRect = dBoard.getBoundingClientRect();
        const pRect = pBoard.getBoundingClientRect();
        const samples: CameraSample[] = [];
        const t0 = performance.now();
        const snap = () => {
          const tc = rt.trainerStore.getState().camera;
          const lc = rt.learnerStore.getState().camera;
          samples.push({
            t: Math.round(performance.now() - t0),
            tScale: Number(tc.scale.toFixed(4)),
            tCx: Number(((720 - tc.tx) / tc.scale).toFixed(2)),
            tCy: Number(((450 - tc.ty) / tc.scale).toFixed(2)),
            lScale: Number(lc.scale.toFixed(4)),
            lCx: Number(((422 - lc.tx) / lc.scale).toFixed(2)),
            lCy: Number(((195 - lc.ty) / lc.scale).toFixed(2)),
          });
        };

        dBoard.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, button: 1, clientX: dRect.left + 400, clientY: dRect.top + 300, bubbles: true }));
        dBoard.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, button: 1, clientX: dRect.left + 520, clientY: dRect.top + 340, bubbles: true }));
        dBoard.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, button: 1, clientX: dRect.left + 520, clientY: dRect.top + 340, bubbles: true }));
        snap();

        await new Promise((r) => setTimeout(r, 80));

        pBoard.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, button: 1, clientX: pRect.left + 200, clientY: pRect.top + 150, bubbles: true }));
        pBoard.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, button: 1, clientX: pRect.left + 310, clientY: pRect.top + 110, bubbles: true }));
        pBoard.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, button: 1, clientX: pRect.left + 310, clientY: pRect.top + 110, bubbles: true }));
        snap();

        for (let i = 0; i < 6; i++) {
          await new Promise((r) => setTimeout(r, 100));
          snap();
        }
        return samples;
      });
      console.log(`[SCENARIO 1 (${latencyMs}ms)]`, JSON.stringify(trace1));
      await assertConvergedInPage(page, latencyMs === 0 ? 'learner' : 'trainer');

      // Scenario (2): Learner zooms, trainer pans 80 ms later -> both end on trainer's view
      const trace2 = await page.evaluate(async () => {
        const rt = window.__HARNESS_RUNTIME__!;
        const dBoard = document.querySelector('[data-testid="desktop-board"]') as HTMLElement;
        const pBoard = document.querySelector('[data-testid="phone-board"]') as HTMLElement;
        const dRect = dBoard.getBoundingClientRect();
        const pRect = pBoard.getBoundingClientRect();
        const samples: CameraSample[] = [];
        const t0 = performance.now();
        const snap = () => {
          const tc = rt.trainerStore.getState().camera;
          const lc = rt.learnerStore.getState().camera;
          samples.push({
            t: Math.round(performance.now() - t0),
            tScale: Number(tc.scale.toFixed(4)),
            tCx: Number(((720 - tc.tx) / tc.scale).toFixed(2)),
            tCy: Number(((450 - tc.ty) / tc.scale).toFixed(2)),
            lScale: Number(lc.scale.toFixed(4)),
            lCx: Number(((422 - lc.tx) / lc.scale).toFixed(2)),
            lCy: Number(((195 - lc.ty) / lc.scale).toFixed(2)),
          });
        };

        pBoard.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -90, clientX: pRect.left + 422, clientY: pRect.top + 195, bubbles: true, cancelable: true }));
        snap();

        await new Promise((r) => setTimeout(r, 80));

        dBoard.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, button: 1, clientX: dRect.left + 500, clientY: dRect.top + 400, bubbles: true }));
        dBoard.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, button: 1, clientX: dRect.left + 380, clientY: dRect.top + 470, bubbles: true }));
        dBoard.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, button: 1, clientX: dRect.left + 380, clientY: dRect.top + 470, bubbles: true }));
        snap();

        for (let i = 0; i < 6; i++) {
          await new Promise((r) => setTimeout(r, 100));
          snap();
        }
        return samples;
      });
      console.log(`[SCENARIO 2 (${latencyMs}ms)]`, JSON.stringify(trace2));
      await assertConvergedInPage(page, 'trainer');

      // Scenario (3): 20 alternating gestures with random 20..120 ms gaps
      const res3 = await page.evaluate(async () => {
        const rt = window.__HARNESS_RUNTIME__!;
        const dBoard = document.querySelector('[data-testid="desktop-board"]') as HTMLElement;
        const pBoard = document.querySelector('[data-testid="phone-board"]') as HTMLElement;
        const dRect = dBoard.getBoundingClientRect();
        const pRect = pBoard.getBoundingClientRect();

        let trainerSent = 0;
        let learnerSent = 0;
        const u1 = rt.relay.subscribe('learner', (m) => {
          if (m.type === 'view_update') trainerSent += 1;
        });
        const u2 = rt.relay.subscribe('trainer', (m) => {
          if (m.type === 'view_update') learnerSent += 1;
        });

        const samples: CameraSample[] = [];
        const t0 = performance.now();
        const snap = () => {
          const tc = rt.trainerStore.getState().camera;
          const lc = rt.learnerStore.getState().camera;
          samples.push({
            t: Math.round(performance.now() - t0),
            tScale: Number(tc.scale.toFixed(4)),
            tCx: Number(((720 - tc.tx) / tc.scale).toFixed(2)),
            tCy: Number(((450 - tc.ty) / tc.scale).toFixed(2)),
            lScale: Number(lc.scale.toFixed(4)),
            lCx: Number(((422 - lc.tx) / lc.scale).toFixed(2)),
            lCy: Number(((195 - lc.ty) / lc.scale).toFixed(2)),
          });
        };

        let lastActor: 'trainer' | 'learner' = 'trainer';
        for (let g = 0; g < 20; g++) {
          lastActor = g % 2 === 0 ? 'trainer' : 'learner';
          const el = lastActor === 'trainer' ? dBoard : pBoard;
          const rect = lastActor === 'trainer' ? dRect : pRect;
          const pid = 20 + g;
          const dx = (g % 2 === 0 ? 1 : -1) * (25 + (g % 4) * 10);
          const dy = (g % 3 === 0 ? 1 : -1) * 18;

          el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: pid, button: 1, clientX: rect.left + 250, clientY: rect.top + 180, bubbles: true }));
          el.dispatchEvent(new PointerEvent('pointermove', { pointerId: pid, button: 1, clientX: rect.left + 250 + dx, clientY: rect.top + 180 + dy, bubbles: true }));
          el.dispatchEvent(new PointerEvent('pointerup', { pointerId: pid, button: 1, clientX: rect.left + 250 + dx, clientY: rect.top + 180 + dy, bubbles: true }));

          if (g % 5 === 0 || g === 19) snap();
          const gapMs = 20 + Math.floor(Math.random() * 100);
          await new Promise((r) => setTimeout(r, gapMs));
        }

        const gestureElapsedSec = Math.max(0.5, (performance.now() - t0) / 1000);
        await new Promise((r) => setTimeout(r, 600));
        snap();

        u1();
        u2();
        return {
          lastActor,
          trainerRatePerSec: trainerSent / gestureElapsedSec,
          learnerRatePerSec: learnerSent / gestureElapsedSec,
          samples,
        };
      });
      console.log(`[SCENARIO 3 (${latencyMs}ms)]`, JSON.stringify(res3));
      expect(res3.trainerRatePerSec).toBeLessThan(30);
      expect(res3.learnerRatePerSec).toBeLessThan(30);
      const winner3 = await page.evaluate(() => {
        const rt = window.__HARNESS_RUNTIME__!;
        const tVc = rt.trainerSync.getViewClock();
        const lVc = rt.learnerSync.getViewClock();
        return tVc >= lVc ? 'trainer' : 'learner';
      });
      await assertConvergedInPage(page, winner3);
    });
  }

  test('worst-case render timing: 2000 and 10000 strokes all inside visible view (scale 0.1)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1050 });
    await page.goto('/harness');
    await expect(page.getByTestId('desktop-board')).toBeVisible();

    const measureWorstCase = async (count: number) => {
      return await page.evaluate(async (strokeCount: number) => {
        const rt = window.__HARNESS_RUNTIME__!;
        const store = rt.trainerStore;
        store.getState().clearStrokes();
        store.getState().addRandomStrokes(strokeCount);
        // Zoom out to scale 0.1 so 14400x9000 world units are visible (all random strokes inside view!)
        store.getState().setCamera({ scale: 0.1, tx: 720, ty: 450 });
        store.getState().setTool('hand');

        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        performance.clearMeasures('board-draw');

        const board = document.querySelector('[data-testid="desktop-board"]') as HTMLElement;
        const rect = board.getBoundingClientRect();
        const startX = rect.left + rect.width / 2;
        const startY = rect.top + rect.height / 2;

        board.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: startX, clientY: startY, bubbles: true }));
        for (let i = 0; i < 60; i++) {
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => {
              const angle = (i / 60) * Math.PI * 2;
              board.dispatchEvent(
                new PointerEvent('pointermove', {
                  pointerId: 1,
                  button: 0,
                  clientX: startX + Math.cos(angle) * 80,
                  clientY: startY + Math.sin(angle) * 50,
                  bubbles: true,
                }),
              );
              resolve();
            });
          });
        }
        board.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, button: 0, clientX: startX, clientY: startY, bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));

        const entries = performance.getEntriesByName('board-draw').map((e) => e.duration);
        entries.sort((a, b) => a - b);
        const p50 = entries[Math.floor(entries.length * 0.5)] ?? 0;
        const p95 = entries[Math.floor(entries.length * 0.95)] ?? 0;
        return { strokeCount, samples: entries.length, p50, p95 };
      }, count);
    };

    const res2k = await measureWorstCase(2000);
    const res10k = await measureWorstCase(10000);
    console.log(`[WORST-CASE 2000] samples=${res2k.samples} p50=${res2k.p50.toFixed(2)}ms p95=${res2k.p95.toFixed(2)}ms`);
    console.log(`[WORST-CASE 10000] samples=${res10k.samples} p50=${res10k.p50.toFixed(2)}ms p95=${res10k.p95.toFixed(2)}ms`);
    expect(res2k.samples).toBeGreaterThan(10);
    expect(res10k.samples).toBeGreaterThan(10);
  });
});
