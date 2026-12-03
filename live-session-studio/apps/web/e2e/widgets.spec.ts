import { expect, test } from '@playwright/test';
import { authenticateContext, createRoomAndPair } from './helpers';

test('syncs widgets and restores active state after reconnect', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires FastAPI and Postgres');
  const room = await createRoomAndPair();
  const trainer = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const learner = await browser.newContext({ viewport: { width: 844, height: 390 }, reducedMotion: 'reduce' });
  try {
    await authenticateContext(trainer, room.roomId, room.trainerToken, 'trainer');
    await authenticateContext(learner, room.roomId, room.learnerToken, 'learner');
    const t = await trainer.newPage();
    const l = await learner.newPage();
    await l.clock.install();
    await t.goto(`/session/${room.roomId}`);
    await l.goto(`/session/${room.roomId}`);
    await expect(l.getByTestId('session-board')).toBeVisible();

    await t.getByRole('button', { name: 'Prompt', exact: true }).click();
    const prompt = t.getByRole('textbox', { name: 'Type a prompt or a question for the learner…' });
    const island = l.getByTestId('message-island');
    await prompt.fill('A <plain> prompt');
    await t.getByRole('button', { name: 'Send prompt', exact: true }).click();
    await expect(island).toContainText('A <plain> prompt');
    await l.clock.fastForward(10100);
    await expect(island).toBeHidden();
    await prompt.fill('Pinned prompt');
    await t.getByRole('button', { name: 'Send prompt', exact: true }).click();
    await l.getByRole('button', { name: 'Keep on canvas' }).click();
    await l.clock.fastForward(10100);
    await expect(island).toContainText('Pinned prompt');

    await prompt.fill('What is 6 × 7?');
    await t.getByRole('button', { name: 'Send as Q&A' }).click();
    await l.getByRole('textbox', { name: 'Type your answer…' }).fill('42');
    await expect(t.getByTestId('learner-answer')).toHaveText('42');
    await l.getByRole('button', { name: 'Submit answer' }).click();
    await expect(t.getByText('Answer submitted')).toBeVisible();
    await l.getByRole('button', { name: 'Close message', exact: true }).click();
    await l.getByRole('button', { name: 'Reopen question' }).click();
    await expect(island).toContainText('What is 6 × 7?');

    await t.getByRole('switch', { name: 'Show meters' }).click();
    await t.getByRole('slider', { name: 'P meter' }).press('End');
    await expect(l.getByRole('meter', { name: 'P meter' })).toHaveAttribute('aria-valuenow', '5');
    await t.getByRole('slider', { name: 'R meter' }).press('End');
    await expect(l.getByRole('meter', { name: 'R meter' })).toHaveAttribute('aria-valuenow', '100');
    await t.getByRole('switch', { name: 'Show meters' }).click();
    await expect(l.getByTestId('shared-meters')).toBeHidden();
    await t.getByRole('button', { name: 'Close panel' }).click();
    await l.getByRole('button', { name: 'Close message', exact: true }).click();

    await t.getByTestId('engage-popover').click();
    await t.getByRole('button', { name: 'Good job', exact: true }).click();
    await expect(l.getByText('Good job')).toBeVisible();
    await t.getByRole('button', { name: 'Balloons', exact: true }).click();
    await t.keyboard.press('Escape');
    const balls = (page: typeof t) => page.getByRole('button', { name: 'Pop balloon' });
    await expect(balls(t)).toHaveCount(8);
    await expect(balls(l)).toHaveCount(8);
    const ids = (page: typeof t) => balls(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-sticker-id')!));
    const wave = await ids(t);
    expect(await ids(l)).toEqual(wave);
    expect((await balls(t).first().boundingBox())!.width).toBeGreaterThan((await balls(l).first().boundingBox())!.width);
    await balls(l).first().click();
    await expect(t.locator(`[data-sticker-id="${wave[0]}"]`)).toHaveCount(0);
    await expect(t.getByText('Learner popped a sticker.')).toBeVisible();
    await balls(t).first().click();
    await expect(l.locator(`[data-sticker-id="${wave[1]}"]`)).toHaveCount(0);

    await t.getByTestId('activities-popover').click();
    await t.getByRole('switch', { name: 'Stopwatch', exact: true }).click();
    await t.getByRole('combobox', { name: 'Track', exact: true }).selectOption('2');
    await t.getByRole('switch', { name: 'Music', exact: true }).click();
    await t.getByRole('switch', { name: 'Calculator', exact: true }).click();
    await t.keyboard.press('Escape');
    await t.getByRole('button', { name: 'Start stopwatch' }).click();
    await expect(l.getByTestId('shared-stopwatch')).toBeVisible();
    await expect(l.getByTestId('shared-music')).toHaveAttribute('data-track', '2');
    const learnerCalculator = l.getByRole('region', { name: 'Calculator', exact: true });
    const trainerCalculator = t.getByRole('region', { name: 'Calculator', exact: true });
    await expect(learnerCalculator).toBeVisible();
    await expect(trainerCalculator).toBeVisible();
    const drawerBox = (await learnerCalculator.boundingBox())!;
    const trainerBox = (await trainerCalculator.boundingBox())!;
    for (const [page, box] of [[l, drawerBox], [t, trainerBox]] as const) {
      const video = (await page.getByTestId('trainer-video-card').boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(video.y + video.height + 10);
    }
    const equals = (await learnerCalculator.getByRole('button', { name: '=', exact: true }).boundingBox())!;
    expect(equals.y + equals.height).toBeLessThanOrEqual(drawerBox.y + drawerBox.height);
    const learnerHandle = learnerCalculator.getByRole('button', { name: 'Move calculator' });
    const handle = (await learnerHandle.boundingBox())!;
    await l.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await l.mouse.down();
    await l.mouse.move(handle.x + handle.width / 2 + 200, handle.y + handle.height / 2 + 20, { steps: 5 });
    await l.mouse.up();
    expect((await learnerCalculator.boundingBox())!.x).toBeGreaterThan(drawerBox.x + 150);
    expect((await trainerCalculator.boundingBox())!.x).toBe(trainerBox.x);
    await trainerCalculator.getByRole('button', { name: 'Move calculator' }).press('ArrowRight');
    expect((await trainerCalculator.boundingBox())!.x).toBeGreaterThan(trainerBox.x);
    await expect(learnerCalculator.getByRole('button', { name: '7', exact: true })).toBeDisabled();
    await t.getByRole('switch', { name: 'Learner may use it' }).click();
    for (const key of ['7', '+', '8', '=']) await learnerCalculator.getByRole('button', { name: key, exact: true }).click();
    await expect(t.getByTestId('shared-calculator-display')).toHaveText('15');
    await expect(l.getByTestId('shared-calculator-display')).toHaveText('15');

    await t.getByRole('button', { name: 'Wait', exact: true }).click();
    await expect(l.getByTestId('wait-overlay')).toBeVisible();
    await t.getByRole('button', { name: 'Freeze', exact: true }).click();
    await expect(l.getByTestId('freeze-overlay')).toBeVisible();
    await l.reload();
    await expect(l.getByTestId('freeze-overlay')).toBeVisible();
    await t.getByRole('button', { name: 'Unfreeze', exact: true }).click();
    await expect(l.getByTestId('wait-overlay')).toBeVisible();
    await t.getByRole('button', { name: 'End wait', exact: true }).click();
    await expect(l.getByTestId('wait-overlay')).toBeHidden();
    await expect(l.getByTestId('shared-stopwatch')).toBeVisible();
    await expect(l.getByTestId('shared-music')).toHaveAttribute('data-track', '2');
    await expect(l.getByTestId('shared-calculator-display')).toHaveText('15');
    await expect(island).toContainText('What is 6 × 7?');
  } finally {
    await learner.close();
    await trainer.close();
  }
});
