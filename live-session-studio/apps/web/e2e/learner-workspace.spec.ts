import { expect, test } from '@playwright/test';
import { authenticateContext, createRoomAndPair } from './helpers';

test.describe('Learner workspace', () => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires the real session server');

  const viewports = [
    { width: 844, height: 390 }, { width: 667, height: 375 }, { width: 932, height: 430 },
    { width: 390, height: 844 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 1600, height: 900 },
  ];

  for (const viewport of viewports) {
    test(`prioritizes the board at ${viewport.width} × ${viewport.height}`, async ({ browser }) => {
      const room = await createRoomAndPair();
      const context = await browser.newContext({ viewport, hasTouch: true });
      try {
        await authenticateContext(context, room.roomId, room.learnerToken, 'learner');
        const page = await context.newPage();
        await page.goto(`/session/${room.roomId}`);
        const board = page.getByTestId('session-board');
        const rotate = page.getByTestId('rotate-screen');
        if (viewport.width < 600 && viewport.width < viewport.height) {
          await expect(rotate).toHaveText(/Rotate your device/);
          await expect(rotate).toBeVisible();
          await expect(board).toBeHidden();
          return;
        }
        await expect(rotate).toBeHidden();
        await expect(board).toBeVisible();
        await expect(page.getByTestId('trainer-video-tile')).toBeVisible();
        const boardBox = (await board.boundingBox())!;
        if (viewport.height < 520) expect(boardBox.height / viewport.height).toBeGreaterThanOrEqual(.96);
        const tools = page.getByRole('group', { name: 'Board tools' });
        await expect(tools).toHaveCSS('flex-direction', 'column');
        await expect(page.getByTestId('options-bar')).toHaveCount(0);
        await tools.getByTestId('tool-pen').tap();
        const palette = page.getByTestId('opt-colour');
        await palette.tap();
        const drawer = page.getByRole('dialog', { name: 'Colour' });
        await expect(drawer).toBeVisible();
        const red = drawer.getByRole('button', { name: 'Red' });
        const purple = drawer.getByRole('button', { name: 'Purple' });
        const [redBox, purpleBox, paletteBox] = await Promise.all([red.boundingBox(), purple.boundingBox(), palette.boundingBox()]);
        expect(purpleBox!.y).toBe(redBox!.y);
        expect(purpleBox!.x).toBeGreaterThan(redBox!.x);
        expect(redBox!.x).toBeGreaterThanOrEqual(paletteBox!.x);
        await red.tap();
        await expect(drawer).toBeHidden();
        await expect(page.getByTestId('tool-pen')).toHaveAttribute('aria-pressed', 'true');
        const controls = page.getByRole('group', { name: 'Session controls' });
        for (const control of await controls.getByRole('button').all()) {
          const bounds = (await control.boundingBox())!;
          expect(bounds.width).toBeGreaterThanOrEqual(36);
          expect(bounds.height).toBeGreaterThanOrEqual(36);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        await page.getByRole('button', { name: 'Minimize trainer video' }).tap();
        await expect(page.getByTestId('trainer-video-tile')).toBeHidden();
        await page.getByRole('button', { name: 'Show trainer video' }).tap();
        await expect(page.getByTestId('trainer-video-tile')).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }

  test('keeps tool permissions, confirms leave, and reports a removed or replaced learner', async ({ browser }) => {
    const room = await createRoomAndPair();
    const trainer = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const learner = await browser.newContext({ viewport: { width: 844, height: 390 } });
    try {
      await authenticateContext(trainer, room.roomId, room.trainerToken, 'trainer');
      await authenticateContext(learner, room.roomId, room.learnerToken, 'learner');
      const trainerPage = await trainer.newPage();
      const learnerPage = await learner.newPage();
      await trainerPage.goto(`/session/${room.roomId}`);
      await learnerPage.goto(`/session/${room.roomId}`);
      await expect(learnerPage.getByTestId('tool-pen')).toBeEnabled();
      await trainerPage.getByTestId('learner-access-popover').click();
      await trainerPage.getByTestId('toggle-learner-draw').click();
      await expect(learnerPage.getByTestId('tool-pen')).toBeDisabled();
      await trainerPage.getByTestId('toggle-learner-draw').click();
      await expect(learnerPage.getByTestId('tool-pen')).toBeEnabled();

      const nextTab = await learner.newPage();
      await nextTab.goto(`/session/${room.roomId}`);
      await expect(learnerPage.getByRole('heading', { name: 'Session opened in another tab' })).toBeVisible();
      await nextTab.getByRole('button', { name: 'Leave', exact: true }).click();
      await nextTab.getByRole('button', { name: 'Stay', exact: true }).click();
      await expect(nextTab.getByTestId('session-board')).toBeVisible();
      await nextTab.getByRole('button', { name: 'Leave', exact: true }).click();
      await nextTab.getByRole('dialog').getByRole('button', { name: 'Leave', exact: true }).click();
      await expect(nextTab).toHaveURL(/\/join$/);

      const response = await fetch(`${room.apiBaseUrl}/api/v2/rooms/${room.roomId}/reject`, {
        method: 'POST', headers: { Authorization: `Bearer ${room.trainerToken}` },
      });
      expect(response.ok).toBe(true);
      await nextTab.goto(`/session/${room.roomId}`);
      await expect(nextTab.getByRole('heading', { name: 'The trainer closed your access' })).toBeVisible();
    } finally {
      await learner.close();
      await trainer.close();
    }
  });
});
