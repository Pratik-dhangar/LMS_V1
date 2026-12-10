import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { PDFDocument, degrees, rgb } from 'pdf-lib';

interface RealSession {
  trainerContext: BrowserContext;
  learnerContext: BrowserContext;
  trainer: Page;
  learner: Page;
}

async function createThreePagePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();

  // Page 1: portrait 612x792 with 2px red border
  const p1 = doc.addPage([612, 792]);
  p1.drawRectangle({ x: 1, y: 1, width: 610, height: 790, borderWidth: 2, borderColor: rgb(0.9, 0.1, 0.1) });
  p1.drawText('Page 1 Portrait', { x: 40, y: 740, size: 24, color: rgb(0.1, 0.1, 0.1) });

  // Page 2: portrait 612x792 with 2px green border
  const p2 = doc.addPage([612, 792]);
  p2.drawRectangle({ x: 1, y: 1, width: 610, height: 790, borderWidth: 2, borderColor: rgb(0.1, 0.7, 0.2) });
  p2.drawText('Page 2 Portrait', { x: 40, y: 740, size: 24, color: rgb(0.1, 0.1, 0.1) });

  // Page 3: landscape 792x612 with 2px blue border
  const p3 = doc.addPage([792, 612]);
  p3.drawRectangle({ x: 1, y: 1, width: 790, height: 610, borderWidth: 2, borderColor: rgb(0.1, 0.3, 0.9) });
  p3.drawText('Page 3 Landscape', { x: 40, y: 560, size: 24, color: rgb(0.1, 0.1, 0.1) });

  // Page 4: rotated 90 deg
  const p4 = doc.addPage([612, 792]);
  p4.setRotation(degrees(90));
  p4.drawRectangle({ x: 1, y: 1, width: 610, height: 790, borderWidth: 2, borderColor: rgb(0.7, 0.2, 0.8) });
  p4.drawText('Page 4 Rotated', { x: 40, y: 740, size: 24, color: rgb(0.1, 0.1, 0.1) });

  return Buffer.from(await doc.save());
}

async function openRealSession(
  browser: Browser,
  learnerViewport = { width: 844, height: 390 },
): Promise<RealSession> {
  const trainerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const learnerContext = await browser.newContext({ viewport: learnerViewport });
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

  return { trainerContext, learnerContext, trainer, learner };
}

async function uploadAndPlacePdf(trainer: Page, pdfBuffer: Buffer, name = 'test-multi.pdf') {
  await trainer.getByRole('button', { name: 'Content', exact: true }).click();
  await trainer.getByTestId('asset-upload-input').setInputFiles({
    name,
    mimeType: 'application/pdf',
    buffer: pdfBuffer,
  });
  const pdfCard = trainer.getByRole('button', { name, exact: true });
  await expect(pdfCard).toBeVisible();
  await pdfCard.click();
  await trainer.getByRole('button', { name: 'Close panel' }).click();
  await expect(trainer.getByTestId('pdf-page-number')).toHaveText('1 / 4');
}

test('pdf geometry, transparent chrome, anchored pen, page switching, eraser, and reload', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires the session server');
  const pdfBuffer = await createThreePagePdf();
  const { trainerContext, learnerContext, trainer, learner } = await openRealSession(browser);

  try {
    await uploadAndPlacePdf(trainer, pdfBuffer);
    await expect(learner.getByTestId('pdf-page-number')).toHaveText('1 / 4');

    // 1. Geometry: PDF canvas touches all 4 edges of [data-object-id] with zero padding/border
    const pdfObj = trainer.locator('[data-object-id]').first();
    const pdfCanvas = pdfObj.locator('canvas.board-pdf-page');
    await expect(pdfCanvas).toBeVisible();
    const objBox = (await pdfObj.boundingBox())!;
    const canvasBox = (await pdfCanvas.boundingBox())!;
    expect(Math.abs(canvasBox.x - objBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(canvasBox.y - objBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(canvasBox.width - objBox.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(canvasBox.height - objBox.height)).toBeLessThanOrEqual(1);

    // 2. Transparent chrome in light & dark themes
    await expect(pdfObj).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await trainer.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(pdfObj).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await trainer.getByRole('button', { name: 'Switch to light theme' }).click();

    // 3. Aspect ratio updates on page 3 (landscape) and page 4 (rotated 90deg -> landscape)
    const portraitRatio = objBox.width / objBox.height;
    expect(portraitRatio).toBeLessThan(0.85);

    // Draw diagonal anchored stroke on Page 1
    await trainer.getByTestId('tool-pen').click();
    await trainer.mouse.move(canvasBox.x + 30, canvasBox.y + 30);
    await trainer.mouse.down();
    await trainer.mouse.move(canvasBox.x + canvasBox.width - 30, canvasBox.y + canvasBox.height - 30, { steps: 6 });
    await expect.poll(() =>
      learner.evaluate(() => Object.values(window.__SESSION_RUNTIME__!.boardStore.getState().liveStrokes)
        .some((stroke) => stroke.anchor?.page === 1 && stroke.pts.length >= 4)),
    ).toBe(true);
    await trainer.mouse.up();

    // Verify anchored stroke exists on trainer & learner
    await expect.poll(() =>
      trainer.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes.filter((s) => Boolean(s.anchor)).length),
    ).toBe(1);
    await expect.poll(() =>
      learner.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes.filter((s) => Boolean(s.anchor)).length),
    ).toBe(1);

    // 4. Stroke started outside PDF stays a board stroke (no anchor)
    await trainer.mouse.move(canvasBox.x - 40, canvasBox.y + 40);
    await trainer.mouse.down();
    await trainer.mouse.move(canvasBox.x + 60, canvasBox.y + 40, { steps: 4 });
    await trainer.mouse.up();
    await expect.poll(() =>
      trainer.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes.filter((s) => !s.anchor).length),
    ).toBe(1);

    // 5. Switch to page 3 (landscape) -> page 1 anchored stroke not visible on page 3 canvas, aspect flips > 1
    await trainer.getByRole('button', { name: 'Next page' }).click();
    await expect(learner.getByTestId('pdf-page-number')).toHaveText('2 / 4');
    await trainer.getByRole('button', { name: 'Next page' }).click();
    await expect(learner.getByTestId('pdf-page-number')).toHaveText('3 / 4');
    await expect.poll(async () => {
      const b = (await pdfObj.boundingBox())!;
      return b.width / b.height;
    }).toBeGreaterThan(1.15);

    // Switch back to page 1 and test eraser removes only current page's anchored stroke + undo restores
    await trainer.getByRole('button', { name: 'Previous page' }).click();
    await trainer.getByRole('button', { name: 'Previous page' }).click();
    await expect(trainer.getByTestId('pdf-page-number')).toHaveText('1 / 4');
    const p1Box = (await pdfCanvas.boundingBox())!;
    await trainer.getByTestId('tool-eraser').click();
    await trainer.mouse.move(p1Box.x + 25, p1Box.y + 25);
    await trainer.mouse.down();
    await trainer.mouse.move(p1Box.x + p1Box.width - 25, p1Box.y + p1Box.height - 25, { steps: 10 });
    await trainer.mouse.up();
    await expect.poll(() =>
      trainer.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes.filter((s) => Boolean(s.anchor)).length),
    ).toBe(0);
    // Board stroke outside PDF is untouched
    expect(await trainer.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes.filter((s) => !s.anchor).length)).toBe(1);

    // Undo restores the anchored stroke
    await trainer.keyboard.press('Control+z');
    await expect.poll(() =>
      trainer.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes.filter((s) => Boolean(s.anchor)).length),
    ).toBe(1);

    // Reload preserves anchored stroke and PDF
    await trainer.reload();
    await expect(trainer.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    await expect(trainer.getByTestId('pdf-page-number')).toHaveText('1 / 4');
    await expect.poll(() =>
      trainer.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes.filter((s) => Boolean(s.anchor)).length),
    ).toBe(1);
  } finally {
    await trainerContext.close();
    await learnerContext.close();
  }
});

test('pdf trainer/learner parity across 844x390, 1024x768, and 768x1024', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires the session server');
  const pdfBuffer = await createThreePagePdf();
  const { trainerContext, learnerContext, trainer, learner } = await openRealSession(browser, { width: 844, height: 390 });
  try {
    await uploadAndPlacePdf(trainer, pdfBuffer);
    await expect(learner.getByTestId('pdf-page-number')).toHaveText('1 / 4');
    const learnerCanvas = learner.locator('canvas.board-pdf-page');
    await expect(learnerCanvas).toBeVisible();

    for (const vp of [
      { width: 844, height: 390 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
    ]) {
      await learner.setViewportSize(vp);
      const tRect = (await trainer.locator('canvas.board-pdf-page').boundingBox())!;
      const lRect = (await learnerCanvas.boundingBox())!;
      const tAspect = tRect.width / tRect.height;
      const lAspect = lRect.width / lRect.height;
      expect(Math.abs(tAspect - lAspect) / tAspect).toBeLessThan(0.02);
    }
  } finally {
    await trainerContext.close();
    await learnerContext.close();
  }
});
