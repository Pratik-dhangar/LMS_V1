import { expect, test } from '@playwright/test';
import { createRoomAndPair } from './helpers';

const viewports = [
  { width: 1440, height: 900 }, { width: 1024, height: 768 },
  { width: 768, height: 1024 }, { width: 1366, height: 768 },
];

for (const viewport of viewports) {
  test(`trainer controls fit ${viewport.width} × ${viewport.height}`, async ({ browser }) => {
    test.skip(process.env.TRANSPORT !== 'server', 'Requires the real session server');
    const { roomId, trainerToken } = await createRoomAndPair();
    const context = await browser.newContext({ viewport });
    try {
      await context.addInitScript(({ roomId: id, token }) => {
        sessionStorage.setItem(`lss_auth_${id}`, JSON.stringify({ token, role: 'trainer' }));
      }, { roomId, token: trainerToken });
      const page = await context.newPage();
      await page.goto(`/session/${roomId}`);
      await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');

      for (const id of ['pen-style', 'learner-access', 'engage', 'activities', 'bucket', 'clear']) {
        const trigger = page.getByTestId(`${id}-popover`);
        await trigger.focus();
        await page.keyboard.press('Enter');
        const popup = page.getByRole('dialog');
        await expect(popup).toBeVisible();
        const box = (await popup.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        await page.keyboard.press('Escape');
        await expect(trigger).toBeFocused();
      }

      const video = page.getByTestId('trainer-video-card');
      await page.getByRole('button', { name: 'Collapse videos' }).click();
      await expect(page.getByTestId('learner-video-tile')).toBeHidden();
      const box = (await video.boundingBox())!;
      await page.mouse.move(box.x + 10, box.y + 10);
      await page.mouse.down();
      await page.mouse.move(viewport.width - 40, viewport.height - 40, { steps: 6 });
      await page.mouse.up();
      await expect(video).toHaveAttribute('data-corner', 'bottom-right');
      await page.setViewportSize({ width: viewport.width + 16, height: viewport.height });
      await expect(video).toHaveAttribute('data-corner', 'bottom-right');
      await page.getByRole('button', { name: 'Expand videos' }).click();
      await expect(page.getByTestId('learner-video-tile')).toBeVisible();

      await page.keyboard.press('p');
      await expect(page.getByTestId('tool-pen')).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('v');
      await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');
      await page.getByRole('button', { name: 'Content', exact: true }).click();
      await page.getByRole('button', { name: 'Apple' }).click();
      await page.getByRole('button', { name: 'Banana' }).click();
      await expect(page.getByAltText('Apple')).toBeVisible();
      await expect(page.getByAltText('Banana')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.keyboard.press('ControlOrMeta+z');
      await expect(page.getByAltText('Banana')).toBeHidden();
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect(page.getByAltText('Banana')).toBeVisible();
      await page.getByRole('button', { name: 'Reset zoom to 100 percent' }).click();
      await expect(page.getByRole('button', { name: 'Reset zoom to 100 percent' })).toHaveText('100%');
    } finally {
      await context.close();
    }
  });
}
