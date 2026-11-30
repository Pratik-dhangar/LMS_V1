import { test, expect } from '@playwright/test';

test('has title and connects to Live Session Studio', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/Live Session Studio/);
  await expect(page.getByText('Infinite Synced Canvas')).toBeVisible();
});
