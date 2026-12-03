import { expect, test, type Locator } from '@playwright/test';
import { authenticateContext, createRoomAndPair } from './helpers';

test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

const videoWidth = (locator: Locator) => locator.evaluate((element: HTMLVideoElement) => element.videoWidth);

test('streams both cameras, announces mute, and reconnects media after a server-side socket close', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires FastAPI and Postgres');
  const room = await createRoomAndPair(undefined, false);
  const trainer = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['camera', 'microphone'] });
  const learner = await browser.newContext({ viewport: { width: 844, height: 390 }, permissions: ['camera', 'microphone'] });
  try {
    await authenticateContext(trainer, room.roomId, room.trainerToken, 'trainer');
    await authenticateContext(learner, room.roomId, room.learnerToken, 'learner');
    const trainerPage = await trainer.newPage();
    const learnerPage = await learner.newPage();
    const icePaths: string[] = [];
    for (const page of [trainerPage, learnerPage]) page.on('request', (req) => {
      const url = new URL(req.url());
      if (req.method() === 'GET' && url.pathname.includes('ice-servers')) icePaths.push(url.pathname);
    });
    await trainerPage.goto(`/session/${room.roomId}`);
    await learnerPage.goto(`/session/${room.roomId}?debug=1`);
    await expect(learnerPage.getByTestId('learner-waiting-screen')).toBeVisible();
    await expect(trainerPage.getByTestId('admit-btn')).toBeVisible();
    expect(icePaths).toHaveLength(0);
    await trainerPage.getByTestId('admit-btn').click();

    const trainerRemote = trainerPage.getByTestId('learner-video-tile').locator('video');
    const learnerRemote = learnerPage.getByTestId('trainer-video-tile').locator('video');
    await Promise.all([trainerRemote, learnerRemote].map((video) => expect.poll(() => videoWidth(video), { timeout: 10000 }).toBeGreaterThan(0)));
    await expect(learnerPage.getByRole('complementary', { name: 'WebRTC diagnostics' })).toContainText('connected');
    await expect(learnerPage.locator('video')).toHaveCount(1);
    for (const [page, role, corner] of [
      [trainerPage, 'learner', trainerRemote],
      [learnerPage, 'trainer', learnerRemote],
    ] as const) {
      const cornerBox = (await corner.boundingBox())!;
      const expand = page.getByRole('button', { name: `Expand ${role} video` });
      await expand.click();
      const video = page.getByTestId('expanded-video-tile').locator('video');
      await expect.poll(() => videoWidth(video)).toBeGreaterThan(0);
      expect((await video.boundingBox())!.width).toBeGreaterThan(cornerBox.width * 2);
      expect(await video.evaluate((element: HTMLVideoElement) => element.muted)).toBe(true);
      await expect(page.locator('.ui-dialog-overlay')).toBeVisible();
      await page.getByRole('button', { name: 'Return video to corner' }).click();
      await expect(video).toHaveCount(0);
      await expect(expand).toBeFocused();
      expect((await corner.boundingBox())!.width).toBe(cornerBox.width);
    }
    await learnerPage.getByRole('button', { name: 'Mute microphone' }).click();
    await expect(trainerPage.getByTestId('learner-video-tile').getByRole('img', { name: 'Microphone muted' })).toBeVisible({ timeout: 2000 });

    const response = await fetch(`${room.apiBaseUrl}/_e2e/rooms/${room.roomId}/disconnect-learner`, {
      method: 'POST', headers: { Authorization: `Bearer ${room.trainerToken}` },
    });
    expect(response.status).toBe(204);
    await expect(learnerPage.getByTestId('connection-status')).toHaveAttribute('data-state', 'reconnecting');
    await expect.poll(() => icePaths.length, { timeout: 15000 }).toBeGreaterThanOrEqual(4);
    await Promise.all([trainerRemote, learnerRemote].map((video) => expect.poll(() => videoWidth(video), { timeout: 15000 }).toBeGreaterThan(0)));
    expect(new Set(icePaths)).toEqual(new Set(['/api/v2/ice-servers']));
    const departure = trainerPage.getByRole('alert').filter({ hasText: 'Learner left the session' });
    await expect(departure).toHaveCount(0);

    await trainerPage.getByRole('button', { name: 'Expand learner video' }).click();
    await expect(trainerPage.getByTestId('expanded-video-tile')).toBeVisible();
    await learnerPage.getByRole('button', { name: 'Leave', exact: true }).click();
    await learnerPage.getByRole('dialog').getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(trainerRemote).toHaveCount(0);
    await expect(trainerPage.getByTestId('expanded-video-tile')).toHaveCount(0);
    await expect(trainerPage.getByTestId('trainer-self-video-tile')).toBeVisible();
    await expect(departure).toBeVisible();
  } finally {
    await learner.close();
    await trainer.close();
  }
});
