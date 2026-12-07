import { expect, test, type Locator } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { authenticateContext, createRoomAndPair } from './helpers';

const afterDir = fileURLToPath(new URL('../../../docs/design/after', import.meta.url));

async function boxesIntersect(a: Locator, b: Locator): Promise<boolean> {
  if ((await a.count()) === 0 || (await b.count()) === 0) return false;
  if (!(await a.first().isVisible()) || !(await b.first().isVisible())) return false;
  const ba = await a.first().boundingBox();
  const bb = await b.first().boundingBox();
  if (!ba || !bb) return false;
  return !(
    ba.x + ba.width <= bb.x + 1 ||
    bb.x + bb.width <= ba.x + 1 ||
    ba.y + ba.height <= bb.y + 1 ||
    bb.y + bb.height <= ba.y + 1
  );
}

test('WP5: matrix options, persistence, selection, accessibility, reachability, keyboard, and screenshots', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires the session server');
  const room = await createRoomAndPair();
  const tc = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const lc = await browser.newContext({ viewport: { width: 844, height: 390 } });
  try {
    await authenticateContext(tc, room.roomId, room.trainerToken, 'trainer');
    await authenticateContext(lc, room.roomId, room.learnerToken, 'learner');
    const t = await tc.newPage();
    const l = await lc.newPage();
    await t.goto(`/session/${room.roomId}`);
    await l.goto(`/session/${room.roomId}`);
    for (const p of [t, l]) {
      await expect(p.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    }

    // 1. Matrix per tool + hand hides bar
    await t.getByTestId('tool-hand').click();
    await expect(t.getByTestId('options-bar')).toHaveCount(0);

    await t.getByTestId('tool-select').click();
    await expect(t.getByTestId('options-bar')).toHaveCount(0);

    await t.getByTestId('tool-pen').click();
    await expect(t.getByTestId('options-bar')).toBeVisible();
    await expect(t.getByTestId('opt-colour')).toBeVisible();
    await expect(t.getByTestId('opt-size-dots')).toBeVisible();
    await expect(t.getByTestId('opt-overflow')).toBeVisible();

    await t.getByTestId('tool-highlighter').click();
    await expect(t.getByTestId('opt-colour')).toBeVisible();
    await expect(t.getByTestId('opt-size-dots')).toBeVisible();

    await t.getByTestId('tool-eraser').click();
    await expect(t.getByTestId('opt-size-dots')).toBeVisible();
    await expect(t.getByTestId('opt-overflow')).toBeVisible();

    await t.getByTestId('tool-shapes').click();
    await expect(t.getByTestId('opt-shape-type')).toBeVisible();
    await expect(t.getByTestId('opt-colour')).toBeVisible();
    await expect(t.getByTestId('opt-fill')).toBeVisible();
    await expect(t.getByTestId('opt-size-dots')).toBeVisible();

    await t.getByTestId('tool-arrow').click();
    await expect(t.getByTestId('opt-arrow-type')).toBeVisible();
    await expect(t.getByTestId('opt-colour')).toBeVisible();
    await expect(t.getByTestId('opt-size-dots')).toBeVisible();
    await expect(t.getByTestId('opt-arrow-head')).toBeVisible();

    await t.getByTestId('tool-text').click();
    await expect(t.getByTestId('opt-colour')).toBeVisible();
    await expect(t.getByTestId('opt-text-size')).toBeVisible();
    await expect(t.getByTestId('opt-bold')).toBeVisible();
    await expect(t.getByTestId('opt-align')).toBeVisible();

    await t.getByTestId('tool-laser').click();
    await expect(t.getByTestId('opt-colour')).toBeVisible();

    // 2. Per-tool settings persist across switches and reload
    await t.getByTestId('tool-pen').click();
    await t.getByTestId('opt-colour').click();
    await t.getByRole('dialog', { name: 'Colour' }).getByRole('button', { name: 'Blue', exact: true }).click();
    await t.getByTestId('opt-size-L').click();

    await t.getByTestId('tool-highlighter').click();
    await t.getByTestId('opt-colour').click();
    await t.getByRole('dialog', { name: 'Colour' }).getByRole('button', { name: 'Pink highlighter', exact: true }).click();

    await t.getByTestId('tool-pen').click();
    expect(await t.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().penColor)).toBe('#2563eb');
    expect(await t.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().penWidthPx)).toBe(8);

    await t.reload();
    await expect(t.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    await t.getByTestId('tool-pen').click();
    expect(await t.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().penColor)).toBe('#2563eb');
    expect(await t.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().penWidthPx)).toBe(8);

    // 3. Selecting shape, arrow, bucket, image shows right options; Esc hides bar
    await t.keyboard.press('r');
    await t.mouse.move(500, 300);
    await t.mouse.down();
    await t.mouse.move(620, 380, { steps: 4 });
    await t.mouse.up();
    await expect(t.getByTestId('opt-fill')).toBeVisible();
    await expect(t.getByTestId('opt-colour')).toBeVisible();
    await expect(t.getByTestId('opt-size-dots')).toBeVisible();

    await t.screenshot({ path: path.join(afterDir, 'trainer-shape-selected-light.png') });

    await t.keyboard.press('Escape');
    await expect(t.getByTestId('options-bar')).toHaveCount(0);

    // 4. Accessible-name audit on trainer & learner
    for (const page of [t, l]) {
      const badButtons = await page.evaluate(() => {
        const allowedText = new Set(['End', 'Leave', 'S', 'M', 'L', 'XL']);
        const issues: string[] = [];
        for (const btn of Array.from(document.querySelectorAll('button'))) {
          if (btn.offsetParent === null) continue;
          const aria = btn.getAttribute('aria-label')?.trim() ?? '';
          const clone = btn.cloneNode(true) as HTMLElement;
          clone.querySelectorAll('.rail-shortcut-hint').forEach((n) => n.remove());
          const text = clone.textContent?.trim() ?? '';
          if (!aria && !text) issues.push(`missing-name:${btn.outerHTML.slice(0, 60)}`);
          if (text && !allowedText.has(text) && !/^\d+%$/.test(text) && !btn.closest('.ui-popover, .ui-dialog')) {
            issues.push(`unexpected-text:${text}`);
          }
        }
        return issues;
      });
      expect(badButtons).toEqual([]);
    }

    // 5. Reachability of key capabilities
    await t.getByTestId('tool-insert').click();
    await expect(t.getByTestId('add-bucket')).toBeVisible();
    await t.getByTestId('add-bucket').click();
    await expect(t.getByTestId('opt-bucket-rename')).toBeVisible();
    await t.keyboard.press('Escape');

    await t.getByTestId('learner-access-popover').click();
    await expect(t.getByTestId('toggle-learner-draw')).toBeVisible();
    await t.keyboard.press('Escape');

    await t.getByTestId('engage-popover').click();
    await expect(t.getByRole('button', { name: 'Bubbles' })).toBeVisible();
    await t.keyboard.press('Escape');

    await t.getByTestId('activities-popover').click();
    await expect(t.getByRole('switch', { name: 'Stopwatch' })).toBeVisible();
    await t.keyboard.press('Escape');
    await expect(t.getByRole('dialog')).toHaveCount(0);

    // 6. Keyboard: roving tabindex in rail + tool shortcuts highlight rail button
    const selectBtn = t.getByTestId('tool-select');
    await selectBtn.focus();
    await expect(selectBtn).toBeFocused();
    await t.keyboard.press('ArrowDown');
    await expect(t.getByTestId('tool-hand')).toBeFocused();
    await t.keyboard.press('p');
    await expect(t.getByTestId('tool-pen')).toHaveAttribute('aria-pressed', 'true');

    // 7. Screenshots for remaining states (light & dark)
    await t.screenshot({ path: path.join(afterDir, 'trainer-pen-light.png') });
    await l.getByTestId('tool-pen').click();
    await l.screenshot({ path: path.join(afterDir, 'learner-pen-light.png') });

    await t.getByTestId('tool-eraser').click();
    await t.getByTestId('opt-overflow').click();
    await t.screenshot({ path: path.join(afterDir, 'trainer-eraser-overflow-light.png') });
    await t.keyboard.press('Escape');

    await t.getByTestId('tool-hand').click();
    await expect(t.getByTestId('options-bar')).toHaveCount(0);
    await t.screenshot({ path: path.join(afterDir, 'trainer-hand-light.png') });

    await t.getByRole('button', { name: 'Switch to dark theme' }).click();
    await t.getByTestId('tool-text').click();
    await t.screenshot({ path: path.join(afterDir, 'trainer-text-dark.png') });
  } finally {
    await tc.close().catch(() => {});
    await lc.close().catch(() => {});
  }
});

test('WP5: no overlap across trainer and learner viewports', async ({ browser }) => {
  test.skip(process.env.TRANSPORT !== 'server', 'Requires the session server');
  const room = await createRoomAndPair();

  const tc = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const lc = await browser.newContext({ viewport: { width: 844, height: 390 } });
  try {
    await authenticateContext(tc, room.roomId, room.trainerToken, 'trainer');
    await authenticateContext(lc, room.roomId, room.learnerToken, 'learner');
    const t = await tc.newPage();
    const l = await lc.newPage();
    await t.goto(`/session/${room.roomId}`);
    await l.goto(`/session/${room.roomId}`);
    await expect(t.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    await expect(l.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');

    await t.getByTestId('tool-pen').click();
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
    ]) {
      await t.setViewportSize(vp);
      const rail = t.getByTestId('tool-rail');
      const bar = t.getByTestId('options-bar');
      const undo = t.locator('.session-undo-redo');
      const zoom = t.locator('.session-zoom');
      const video = t.getByTestId('trainer-video-card');
      expect(await boxesIntersect(rail, bar)).toBe(false);
      expect(await boxesIntersect(rail, video)).toBe(false);
      expect(await boxesIntersect(bar, undo)).toBe(false);
      expect(await boxesIntersect(bar, zoom)).toBe(false);
      expect(await boxesIntersect(bar, video)).toBe(false);
    }

    await l.getByTestId('tool-pen').click();
    for (const vp of [
      { width: 844, height: 390 },
      { width: 667, height: 375 },
      { width: 932, height: 430 },
    ]) {
      await l.setViewportSize(vp);
      const rail = l.getByTestId('tool-rail');
      const bar = l.getByTestId('options-bar');
      const controls = l.locator('.learner-controls');
      const video = l.getByTestId('trainer-video-card');
      expect(await boxesIntersect(rail, bar)).toBe(false);
      expect(await boxesIntersect(rail, video)).toBe(false);
      expect(await boxesIntersect(bar, video)).toBe(false);
      expect(await boxesIntersect(controls, video)).toBe(false);
    }
  } finally {
    await tc.close().catch(() => {});
    await lc.close().catch(() => {});
  }
});
