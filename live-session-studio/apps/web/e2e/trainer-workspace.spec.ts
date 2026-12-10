import { expect, test } from '@playwright/test';
import { authenticateContext, createRoomAndPair, resetStudioZoom } from './helpers';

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
      await expect(page.getByRole('button', { name: /learner frame/i })).toHaveCount(0);

      for (const id of ['learner-access-popover', 'engage-popover', 'activities-popover', 'tool-insert', 'opt-colour']) {
        if (id === 'opt-colour') await page.getByTestId('tool-pen').click();
        const trigger = page.getByTestId(id);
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
      await expect(page.getByTestId('trainer-self-video-tile')).toBeVisible();
      await expect(page.getByTestId('learner-video-tile')).toHaveCount(0);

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
      await resetStudioZoom(page);
      await expect(page.getByRole('button', { name: 'Zoom presets', exact: true })).toHaveText('100%');
    } finally {
      await context.close();
    }
  });
}

test('spawns the same visible bucket size at different zooms and keeps labels readable', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires the real session server');
  const { roomId, trainerToken } = await createRoomAndPair();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await authenticateContext(context, roomId, trainerToken, 'trainer');
    const page = await context.newPage();
    await page.goto(`/session/${roomId}`);
    await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    const reset = page.getByRole('button', { name: 'Zoom presets', exact: true });
    await resetStudioZoom(page);
    const spawn = async () => {
      await page.getByTestId('tool-insert').click();
      await page.getByTestId('add-bucket').click();
      await page.keyboard.press('Escape');
    };
    const body = (index: number) => page.locator('.board-bucket').nth(index);
    const label = (index: number) => body(index).locator('.board-bucket-label');
    await spawn();
    await expect(label(0)).toHaveText('Bucket 1');
    const size = (await body(0).boundingBox())!;
    const labelHeight = (await label(0).boundingBox())!.height;
    for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await expect(reset).toHaveText('33%');
    await expect.poll(async () => (await label(0).boundingBox())!.height).toBeCloseTo(labelHeight, 0);
    await spawn();
    await expect(label(1)).toHaveText('Bucket 2');
    const zoomed = (await body(1).boundingBox())!;
    const video = (await page.getByTestId('trainer-video-card').boundingBox())!;
    expect(zoomed.x).toBeGreaterThan(video.x + video.width);
    expect(zoomed.width).toBeCloseTo(size.width, 0);
    expect(zoomed.height).toBeCloseTo(size.height, 0);
    expect((await label(1).boundingBox())!.height).toBeCloseTo(labelHeight, 0);

    await resetStudioZoom(page);
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await spawn();
    await expect(label(2)).toHaveText('Bucket 3');
    const enlarged = (await body(2).boundingBox())!;
    expect(enlarged.width).toBeCloseTo(size.width, 0);
    expect(enlarged.height).toBeCloseTo(size.height, 0);
  } finally {
    await context.close();
  }
});
