import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { authenticateContext, createRoomAndPair } from './helpers';

test('uploads and places assets, follows page and playback changes, and restores late-join state', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires FastAPI and Postgres');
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
    await t.getByRole('button', { name: 'Content', exact: true }).click();
    const paths = ['circle.png', 'worksheet.pdf', 'clip.mp4'].map((name) => fileURLToPath(new URL(`./fixtures/media/${name}`, import.meta.url)));
    await t.getByTestId('asset-upload-input').setInputFiles(paths);
    const imageCard = t.getByRole('button', { name: 'circle.png', exact: true });
    const pdfCard = t.getByRole('button', { name: 'worksheet.pdf', exact: true });
    const videoCard = t.getByRole('button', { name: 'clip.mp4', exact: true });
    await expect(videoCard).toBeVisible();
    await imageCard.click();
    await expect(l.getByAltText('circle.png')).toBeVisible();
    await expect(l.getByAltText('circle.png').locator('xpath=ancestor::*[@data-object-id][1]'))
      .toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    await pdfCard.scrollIntoViewIfNeeded();
    const box = (await pdfCard.boundingBox())!;
    await t.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await t.mouse.down();
    await t.mouse.move(365, 412, { steps: 8 });
    await t.mouse.up();
    await expect(l.getByTestId('pdf-page-number')).toHaveText('1 / 2');
    await t.getByRole('button', { name: 'Next page' }).click();
    await expect(l.getByTestId('pdf-page-number')).toHaveText('2 / 2', { timeout: 1000 });
    await videoCard.click();
    await t.getByRole('button', { name: 'Close panel' }).click();
    const tVideo = t.locator('.board-uploaded-video');
    const lVideo = l.locator('.board-uploaded-video');
    await expect.poll(() => tVideo.evaluate((video: HTMLVideoElement) => video.readyState), { timeout: 8000 }).toBeGreaterThan(0);
    await tVideo.evaluate(async (video: HTMLVideoElement) => { await video.play(); });
    await expect.poll(() => lVideo.evaluate((video: HTMLVideoElement) => video.paused), { timeout: 1000 }).toBe(false);
    await tVideo.evaluate((video: HTMLVideoElement) => { video.pause(); video.currentTime = 3.4; });
    await expect.poll(() => lVideo.evaluate((video: HTMLVideoElement) => ({ paused: video.paused, time: Math.round(video.currentTime * 10) })),
      { timeout: 1000 }).toEqual({ paused: true, time: 34 });

    const positions = () => l.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().objects.map(({ id, x, y }) => ({ id, x, y })));
    const previous = await positions();
    expect(previous).toHaveLength(3);
    await l.reload();
    await expect(l.getByTestId('pdf-page-number')).toHaveText('2 / 2');
    await expect.poll(positions).toEqual(previous);
    await expect.poll(() => lVideo.evaluate((video: HTMLVideoElement) => Math.round(video.currentTime * 10))).toBe(34);
  } finally {
    await learner.close();
    await trainer.close();
  }
});
