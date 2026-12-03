import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme, viewport: { width: 960, height: 640 } });

    for (const [path, name] of [['/', 'create'], ['/join', 'join']] as const) {
      test(`${name} room shell`, async ({ page }) => {
        await page.goto(path);
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await expect(page).toHaveScreenshot(`${name}-${colorScheme}.png`, { maxDiffPixelRatio: 0.02 });
      });
    }
  });
}

test('remembers the manual theme when navigating and reloading', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await page.getByRole('link', { name: 'Join room' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('a learner can join by code, leave and return, and receive placed images', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires FastAPI and Postgres');
  const trainer = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 1440, height: 900 } });
  const learner = await browser.newContext({ viewport: { width: 844, height: 390 } });
  try {
    const trainerPage = await trainer.newPage();
    await trainerPage.goto('/');
    await trainerPage.getByTestId('create-room-btn').click();
    const code = trainerPage.getByTestId('created-join-code');
    await expect(code).toHaveText(/^[A-Z2-9]{8}$/);
    await trainerPage.getByRole('button', { name: 'Copy link' }).click();
    await expect(trainerPage.getByRole('status')).toHaveText('Join link copied.');
    const copied = await trainerPage.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(`code=${await code.textContent()}`);

    await trainerPage.getByTestId('enter-session-btn').click();
    await expect(trainerPage.getByRole('button', { name: 'Notes', exact: true })).toHaveCount(0);
    await trainerPage.getByRole('button', { name: 'Content', exact: true }).click();
    await trainerPage.getByTestId('asset-upload-input').setInputFiles(fileURLToPath(new URL('./fixtures/media/circle.png', import.meta.url)));
    const imageCard = trainerPage.getByRole('button', { name: 'circle.png', exact: true });
    await imageCard.click();

    const learnerPage = await learner.newPage();
    await learnerPage.goto('/join');
    await learnerPage.getByLabel('Join code').fill(codeFromLink(copied).toLowerCase());
    await learnerPage.getByLabel('Your name').fill('Morgan');
    await learnerPage.getByRole('button', { name: 'Join room' }).click();
    await expect(learnerPage.getByTestId('learner-waiting-screen')).toBeVisible();
    await expect(trainerPage.getByRole('dialog', { name: 'Morgan', exact: true })).toBeVisible();
    await expect(learnerPage.getByTestId('session-board')).toHaveCount(0);
    await learnerPage.getByRole('button', { name: 'Leave waiting room' }).click();
    await expect(learnerPage).toHaveURL(/\/join$/);
    const departure = trainerPage.getByRole('alert').filter({ hasText: 'Morgan left the session' });
    await expect(departure).toBeVisible();
    await learnerPage.getByRole('button', { name: 'Rejoin session' }).click();
    await expect(learnerPage.getByTestId('learner-waiting-screen')).toBeVisible();
    await expect(trainerPage.getByRole('dialog', { name: 'Morgan', exact: true })).toBeVisible();
    await trainerPage.getByTestId('admit-btn').click();
    await expect(learnerPage.getByTestId('session-board')).toBeVisible();
    await expect(learnerPage.getByAltText('circle.png')).toBeVisible();

    const card = (await imageCard.boundingBox())!;
    await trainerPage.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
    await trainerPage.mouse.down();
    await trainerPage.mouse.move(365, 412, { steps: 8 });
    await trainerPage.mouse.up();
    await expect(learnerPage.getByAltText('circle.png')).toHaveCount(2);
    const imagePositions = () => learnerPage.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState()
      .objects.filter(({ kind }) => kind === 'image').map(({ x, y }) => ({ x, y })));
    const placed = await imagePositions();
    expect(placed[0]).not.toEqual(placed[1]);

    await learnerPage.getByRole('button', { name: 'Leave', exact: true }).click();
    await learnerPage.getByRole('dialog').getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(learnerPage).toHaveURL(/\/join$/);
    await learnerPage.getByRole('button', { name: 'Rejoin session' }).click();
    await expect(learnerPage.getByAltText('circle.png')).toHaveCount(2);
    await expect.poll(imagePositions).toEqual(placed);
    await expect(trainerPage.getByTestId('learner-video-tile')).toBeVisible();
  } finally {
    await learner.close();
    await trainer.close();
  }
});

function codeFromLink(link: string): string {
  return new URL(link).searchParams.get('code') ?? '';
}
