import { expect, test, type Page } from '@playwright/test';
import { authenticateContext, createRoomAndPair } from './helpers';

test('cursor coordinates survive zoom, laser expires, permissions and rate are enforced', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires the session server');
  const room = await createRoomAndPair();
  const tc = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const lc = await browser.newContext({ viewport: { width: 844, height: 390 } });
  try {
    await authenticateContext(tc, room.roomId, room.trainerToken, 'trainer');
    await authenticateContext(lc, room.roomId, room.learnerToken, 'learner');
    const t = await tc.newPage(), l = await lc.newPage();
    const sent = new Map<Page, number>([[t, 0], [l, 0]]);
    for (const page of [t, l]) page.on('websocket', (ws) => ws.on('framesent', ({ payload }) => {
      const message = JSON.parse(String(payload));
      if (message.type === 'ephemeral' && message.payload.topic === 'cursor') sent.set(page, sent.get(page)! + 1);
    }));
    await t.goto(`/session/${room.roomId}`); await l.goto(`/session/${room.roomId}`);
    for (const page of [t, l]) await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    for (const [source, target] of [[t, l], [l, t]]) {
      await source.keyboard.press('l');
      for (const scale of [1, 1.5]) {
        await source.evaluate((scale) => window.__SESSION_RUNTIME__!.boardStore.getState().setCamera({ scale, tx: 400, ty: 150 }), scale);
        sent.set(source, 0);
        const before = Date.now();
        for (let i = 0; i < 30; i++) await source.mouse.move(500 + i, 200 + i / 3);
        await source.mouse.move(560, 230);
        await expect(target.locator('.teaching-cursor-name')).toBeVisible();
        const error = () => target.evaluate(() => {
          const circles = Array.from(document.querySelectorAll('[data-testid="cursor-layer"] circle')).filter((item) => (item as SVGCircleElement).style.display !== 'none');
          const circle = circles.at(-1) as SVGCircleElement;
          if (!circle) return 100;
          const camera = window.__SESSION_RUNTIME__!.boardStore.getState().camera;
          return Math.hypot(circle.cx.baseVal.value - (Number(circle.dataset.worldX) * camera.scale + camera.tx),
            circle.cy.baseVal.value - (Number(circle.dataset.worldY) * camera.scale + camera.ty));
        });
        await expect.poll(error).toBeLessThan(2);
        const elapsed = (Date.now() - before) / 1000;
        expect(sent.get(source)!).toBeLessThanOrEqual(Math.ceil(elapsed * 25) + 1);
        await expect(target.locator('.teaching-cursor-name')).toHaveCount(0, { timeout: 2000 });
      }
      expect(await source.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes.length)).toBe(0);
    }
    await l.keyboard.press('p');
    await l.mouse.move(460, 170);
    await expect(t.locator('.teaching-cursor-name')).toHaveText('Learner');
    await t.getByRole('button', { name: 'Teaching tools', exact: true }).click();
    await t.getByRole('switch', { name: "Show learner's cursor" }).click();
    await expect(t.locator('.teaching-cursor-name')).toHaveCount(0);
    await t.getByRole('switch', { name: "Show learner's cursor" }).click();
    await t.keyboard.press('Escape');
    await l.getByTestId('session-board').dispatchEvent('pointermove', { pointerId: 99, pointerType: 'touch', clientX: 470, clientY: 170, buttons: 0 });
    const countBefore = sent.get(l);
    await l.getByTestId('session-board').dispatchEvent('pointermove', { pointerId: 99, pointerType: 'touch', clientX: 480, clientY: 170, buttons: 0 });
    expect(sent.get(l)).toBe(countBefore);
    await expect(t.locator('.teaching-cursor-name')).toHaveCount(0, { timeout: 3500 });
    await t.getByTestId('learner-access-popover').click();
    await t.getByTestId('toggle-learner-draw').click();
    await t.keyboard.press('Escape');
    await expect(l.getByRole('button', { name: 'Laser pointer', exact: true })).toBeDisabled();
    await l.keyboard.press('l');
    expect(await l.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().tool)).not.toBe('laser');
  } finally { await tc.close(); await lc.close(); }
});
