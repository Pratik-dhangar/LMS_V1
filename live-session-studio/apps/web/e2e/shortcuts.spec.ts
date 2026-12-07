import { expect, test } from '@playwright/test';
import { authenticateContext, createRoomAndPair } from './helpers';

test('registry shortcuts respect typing, role and draw permission, and help traps focus', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires server');
  const room = await createRoomAndPair();
  const tc = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const lc = await browser.newContext({ viewport: { width: 844, height: 390 } });
  try {
    await authenticateContext(tc, room.roomId, room.trainerToken, 'trainer');
    await authenticateContext(lc, room.roomId, room.learnerToken, 'learner');
    const t = await tc.newPage(), l = await lc.newPage();
    await t.goto(`/session/${room.roomId}`); await l.goto(`/session/${room.roomId}`);
    for (const page of [t, l]) await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    for (const [key, tool] of [['g', 'triangle'], ['Shift+A', 'line'], ['a', 'arrow'], ['m', 'highlighter']]) {
      await t.keyboard.press(key);
      expect(await t.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().tool)).toBe(tool);
    }
    await t.getByRole('button', { name: 'Prompt', exact: true }).click();
    const input = t.getByRole('textbox').first();
    await input.focus();
    await t.keyboard.type('vlmrghopa012+-?');
    expect(await t.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().tool)).toBe('highlighter');
    await t.getByRole('button', { name: 'Close panel' }).click();
    await t.getByRole('button', { name: /Keyboard shortcuts/ }).click();
    const dialog = t.getByRole('dialog', { name: 'Keyboard shortcuts', exact: true });
    await expect(dialog).not.toContainText('?+Z');
    await expect(dialog).not.toContainText('?+z');
    for (const group of ['Tools', 'View', 'Edit']) await expect(dialog.getByRole('region', { name: group })).toBeVisible();
    for (let i = 0; i < 5; i++) await t.keyboard.press('Tab');
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    await t.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await t.keyboard.press('?');
    await expect(dialog).toBeVisible();
    await t.keyboard.press('Escape');
    for (const [key, tool] of [['h', 'hand'], ['p', 'pen'], ['m', 'highlighter'], ['l', 'laser']]) {
      await l.keyboard.press(key);
      expect(await l.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().tool)).toBe(tool);
    }
    await t.getByTestId('learner-access-popover').click();
    await t.getByTestId('toggle-learner-draw').click();
    await t.keyboard.press('Escape');
    await expect(l.getByRole('button', { name: 'Laser pointer', exact: true })).toBeDisabled();
    for (const key of ['p', 'm', 'l']) {
      await l.keyboard.press(key);
      expect(await l.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().tool)).toBe('select');
    }
  } finally { await tc.close(); await lc.close(); }
});
