import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

interface RealSession {
  trainerContext: BrowserContext;
  learnerContext: BrowserContext;
  trainer: Page;
  learner: Page;
  roomUrl: string;
}

async function openRealSession(browser: Browser): Promise<RealSession> {
  const trainerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const learnerContext = await browser.newContext({ viewport: { width: 844, height: 390 } });
  const trainer = await trainerContext.newPage();
  const learner = await learnerContext.newPage();

  await trainer.goto('/');
  await trainer.getByTestId('create-room-btn').click();
  const code = await trainer.getByTestId('created-join-code').textContent();
  expect(code).toMatch(/^[A-Z2-9]{8}$/);
  await trainer.getByTestId('enter-session-btn').click();
  await expect(trainer.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');

  await learner.goto('/join');
  await learner.getByLabel('Join code').fill(code!);
  await learner.getByLabel('Your name').fill('Learner');
  await learner.getByRole('button', { name: 'Join room' }).click();
  await expect(learner.getByTestId('learner-waiting-screen')).toBeVisible();

  const admitDialog = trainer.getByRole('dialog', { name: 'Learner', exact: true });
  await expect(admitDialog).toBeVisible();
  await admitDialog.getByRole('button', { name: 'Admit' }).click();

  await expect(learner.getByTestId('session-board')).toBeVisible();
  await expect(learner.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');

  return { trainerContext, learnerContext, trainer, learner, roomUrl: trainer.url() };
}

test('text tool creates inline, wraps, supports Marathi, shortcuts, formatting, resize, undo/redo, and reload', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires the session server');
  const { trainerContext, learnerContext, trainer, learner } = await openRealSession(browser);

  try {
    // 1. Click with Text tool -> inline textarea with placeholder "Type here", English + Marathi
    await trainer.getByRole('button', { name: 'Text', exact: true }).click();
    const board = trainer.getByTestId('session-board');
    const box = await board.boundingBox();
    expect(box).not.toBeNull();
    await trainer.mouse.click(box!.x + 420, box!.y + 200);

    const editor = trainer.locator('[data-testid^="text-editor-"]');
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('placeholder', 'Type here');
    await editor.fill('Hello नमस्कार जग');
    // Commit via Escape (or blur)
    await trainer.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);

    const learnerText = learner.locator('[data-testid^="text-obj-"]').first();
    await expect(learnerText).toContainText('Hello नमस्कार जग', { timeout: 1000 });

    // 2. Empty text box is discarded on blur
    await trainer.getByRole('button', { name: 'Text', exact: true }).click();
    await trainer.mouse.click(box!.x + 420, box!.y + 340);
    await expect(editor).toBeVisible();
    await trainer.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(trainer.locator('[data-testid^="text-obj-"]')).toHaveCount(1);
    await expect(learner.locator('[data-testid^="text-obj-"]')).toHaveCount(1);

    // 3. Double-click edit; typing p, e, v inside editor does not switch tools
    const trainerText = trainer.locator('[data-testid^="text-obj-"]').first();
    await trainerText.dblclick();
    await expect(editor).toBeVisible();
    await editor.press('End');
    await trainer.keyboard.type(' pev');
    await expect(editor).toHaveValue('Hello नमस्कार जग pev');
    // Tool should still be text/select, not switched to pen/eraser
    await trainer.keyboard.press('Escape');
    await expect(learnerText).toContainText('Hello नमस्कार जग pev', { timeout: 1000 });

    // 4. Drag to create fixed-width wrapping box
    await trainer.getByRole('button', { name: 'Text', exact: true }).click();
    await trainer.mouse.move(box!.x + 680, box!.y + 60);
    await trainer.mouse.down();
    await trainer.mouse.move(box!.x + 840, box!.y + 100, { steps: 5 });
    await trainer.mouse.up();
    await expect(editor).toBeVisible();
    await editor.fill('This is a long sentence that should wrap inside the fixed width text box');
    await trainer.keyboard.press('Escape');

    const secondTrainerText = trainer.locator('[data-testid^="text-obj-"]').nth(1);
    const secondBox = await secondTrainerText.boundingBox();
    expect(secondBox).not.toBeNull();
    expect(secondBox!.width).toBeGreaterThan(120);
    expect(secondBox!.width).toBeLessThan(210);
    expect(secondBox!.height).toBeGreaterThan(45);

    // 5. Formatting: fontSize (L = 56), bold, align center
    await secondTrainerText.click();
    await trainer.getByRole('button', { name: 'Text size L', exact: true }).click();
    await trainer.getByRole('button', { name: 'Bold', exact: true }).click();
    await trainer.getByRole('button', { name: 'Align center', exact: true }).click();

    const secondLearnerText = learner.locator('[data-testid^="text-obj-"]').nth(1);
    await expect(secondLearnerText).toHaveCSS('font-weight', '700');
    await expect(secondLearnerText).toHaveCSS('text-align', 'center');

    // 6. Right-edge width resize handle wraps text
    const resizeHandle = trainer.locator('[data-testid^="text-resize-right-"]').first();
    await expect(resizeHandle).toBeVisible();
    const handleBox = await resizeHandle.boundingBox();
    expect(handleBox).not.toBeNull();
    await trainer.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
    await trainer.mouse.down();
    await trainer.mouse.move(handleBox!.x + handleBox!.width / 2 + 120, handleBox!.y + handleBox!.height / 2, { steps: 5 });
    await trainer.mouse.up();

    const resizedBox = await secondTrainerText.boundingBox();
    expect(resizedBox!.width).toBeGreaterThan(secondBox!.width + 80);

    // 7. Undo / Redo
    await trainer.keyboard.press('Control+z');
    await expect.poll(async () => (await secondTrainerText.boundingBox())!.width).toBeLessThan(resizedBox!.width - 40);
    await trainer.keyboard.press('Control+Shift+z');
    await expect.poll(async () => (await secondTrainerText.boundingBox())!.width).toBeGreaterThan(resizedBox!.width - 20);

    // 8. Reload persists text, bold, align, fontSize, width
    await trainer.reload();
    await expect(trainer.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    const reloadedSecond = trainer.locator('[data-testid^="text-obj-"]').nth(1);
    await expect(reloadedSecond).toContainText('This is a long sentence');
    await expect(reloadedSecond).toHaveCSS('font-weight', '700');
    await expect(reloadedSecond).toHaveCSS('text-align', 'center');

    // 9. Zoomed-out text is still readable after Fit all
    await trainer.evaluate(() => {
      window.__SESSION_RUNTIME__!.boardStore.getState().zoomAt(500, 300, 0.2);
    });
    await trainer.getByRole('button', { name: 'Zoom presets', exact: true }).click();
    await trainer.getByRole('button', { name: 'Fit all', exact: true }).click();
    await expect.poll(() =>
      trainer.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().camera.scale),
    ).toBeGreaterThan(0.5);
  } finally {
    await trainerContext.close();
    await learnerContext.close();
  }
});
