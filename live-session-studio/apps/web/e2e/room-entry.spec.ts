import { expect, test } from '@playwright/test';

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

test('a learner can join with the displayed code alone', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires FastAPI and Postgres');
  const trainer = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const learner = await browser.newContext();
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
    const learnerPage = await learner.newPage();
    await learnerPage.goto('/join');
    await learnerPage.getByLabel('Join code').fill(codeFromLink(copied).toLowerCase());
    await learnerPage.getByLabel('Your name').fill('Morgan');
    await learnerPage.getByRole('button', { name: 'Join room' }).click();
    await expect(learnerPage.getByTestId('learner-waiting-screen')).toBeVisible();
    await trainerPage.getByTestId('admit-btn').click();
    await expect(learnerPage.getByTestId('session-board')).toBeVisible();
  } finally {
    await learner.close();
    await trainer.close();
  }
});

function codeFromLink(link: string): string {
  return new URL(link).searchParams.get('code') ?? '';
}
