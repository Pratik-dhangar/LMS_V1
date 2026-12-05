import { expect, test } from '@playwright/test';
import { authenticateContext, createRoomAndPair, resetStudioZoom } from './helpers';

test('shares teaching gestures, shapes, highlighter, signals and a forced trainer view', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires the session server');
  const room = await createRoomAndPair();
  const trainer = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const learner = await browser.newContext({ viewport: { width: 844, height: 390 } });
  try {
    await authenticateContext(trainer, room.roomId, room.trainerToken, 'trainer');
    await authenticateContext(learner, room.roomId, room.learnerToken, 'learner');
    const t = await trainer.newPage();
    const l = await learner.newPage();
    await t.goto(`/session/${room.roomId}`);
    await l.goto(`/session/${room.roomId}`);
    for (const page of [t, l]) await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');

    await t.keyboard.press('?');
    await expect(t.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await t.getByRole('button', { name: 'Close shortcuts' }).click();
    await t.keyboard.press('l');
    await t.mouse.move(600, 300);
    await t.mouse.down();
    await t.mouse.move(650, 330, { steps: 5 });
    await t.mouse.up();
    await expect(l.locator('.teaching-cursor-name')).toHaveText('Trainer');
    expect(await t.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes.length)).toBe(0);
    await l.getByRole('button', { name: 'Laser pointer', exact: true }).click();
    await l.mouse.move(500, 180);
    await expect(t.locator('.teaching-cursor-name')).toHaveText('Learner');

    for (const [key, title] of [['r', 'rectangle'], ['o', 'ellipse'], ['a', 'arrow']] as const) {
      await t.keyboard.press(key);
      await t.mouse.move(650, 300);
      await t.mouse.down();
      await t.keyboard.down('Shift');
      await t.mouse.move(780, 390, { steps: 5 });
      await t.mouse.up();
      await t.keyboard.up('Shift');
      await expect(l.getByRole('img', { name: title, exact: true })).toBeVisible();
    }
    await t.getByRole('button', { name: 'Zoom to selection', exact: true }).click();
    await resetStudioZoom(t);
    await t.keyboard.press('m');
    await t.mouse.move(620, 420);
    await t.mouse.down();
    await t.mouse.move(810, 420, { steps: 8 });
    await t.mouse.up();
    const highlighter = () => l.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes[0]?.color);
    await expect.poll(highlighter).toBe('#facc15');
    await expect.poll(() => l.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes[0]?.tool)).toBe('highlighter');
    expect(await t.evaluate(() => {
      const state = window.__SESSION_RUNTIME__!.boardStore.getState();
      return state.strokes[0]!.width * state.camera.scale / state.penWidthPx;
    })).toBeCloseTo(6);

    await l.getByRole('button', { name: 'Quick signals', exact: true }).click();
    await l.getByRole('button', { name: 'I need help', exact: true }).click();
    await expect(t.getByRole('status').filter({ hasText: 'Learner · I need help' })).toBeVisible();
    await l.keyboard.press('Escape');
    await l.evaluate(() => {
      const board = window.__SESSION_RUNTIME__!.boardStore.getState();
      board.panBy(300, 100);
      board.setLearnerMovedAway(true);
    });
    await t.getByRole('button', { name: 'Bring learner here', exact: true }).click();
    await expect.poll(() => l.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().learnerMovedAway)).toBe(false);
    await l.reload();
    await expect(l.getByRole('img', { name: 'rectangle', exact: true })).toBeVisible();
    await expect.poll(highlighter).toBe('#facc15');
    await expect(l.locator('.teaching-cursor-name')).toHaveCount(0);
  } finally {
    await learner.close();
    await trainer.close();
  }
});
