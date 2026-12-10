import { expect, test, type Browser, type Page } from '@playwright/test';
import { authenticateContext, createRoomAndPair, resetStudioZoom } from './helpers';

async function pair(browser: Browser, sameSize = true, admit = true) {
  const room = await createRoomAndPair(undefined, admit);
  const tc = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const lc = await browser.newContext({ viewport: sameSize ? { width: 1440, height: 900 } : { width: 844, height: 390 } });
  await authenticateContext(tc, room.roomId, room.trainerToken, 'trainer');
  await authenticateContext(lc, room.roomId, room.learnerToken, 'learner');
  const t = await tc.newPage(), l = await lc.newPage();
  await t.goto(`/session/${room.roomId}`); await l.goto(`/session/${room.roomId}`);
  await expect(t.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
  if (admit) await expect(l.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
  else await expect(l.getByTestId('learner-waiting-screen')).toBeVisible();
  return { t, l, close: async () => { await tc.close(); await lc.close(); } };
}

async function draw(page: Page, key: string, x: number, y: number, dx: number, dy: number, shift = false) {
  await page.keyboard.press(key);
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 10 }); await page.mouse.up();
  if (shift) await page.keyboard.up('Shift');
}
const objects = (page: Page) => page.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().objects);
const strokes = (page: Page) => page.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().strokes);
const camera = (page: Page) => page.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().camera);
const view = (page: Page) => page.evaluate(() => {
  const { camera: c, viewport: v } = window.__SESSION_RUNTIME__!.boardStore.getState();
  return { cx: (v.width / 2 - c.tx) / c.scale, cy: (v.height / 2 - c.ty) / c.scale, w: v.width / c.scale, h: v.height / c.scale };
});

test.beforeEach(() => test.skip(process.env.TRANSPORT !== 'server', 'Requires the session server'));

test('shows each participant’s pen stroke on the other canvas before pointer up', async ({ browser }) => {
  const { t, l, close } = await pair(browser);
  try {
    for (const [drawer, viewer, author] of [[t, l, 'trainer'], [l, t, 'learner']] as const) {
      await drawer.getByTestId('tool-pen').click();
      await drawer.mouse.move(530, 330);
      await drawer.mouse.down();
      await drawer.mouse.move(610, 380, { steps: 8 });
      const preview = await viewer.waitForFunction((role) => {
        const { liveStrokes, strokes } = window.__SESSION_RUNTIME__!.boardStore.getState();
        const live = Object.values(liveStrokes).find((line) => line.author === role && line.pts.length >= 4);
        return live && !strokes.some((line) => line.id === live.id) ? live.id : false;
      }, author, { timeout: 2_000 });
      const id = await preview.jsonValue();
      await drawer.mouse.move(680, 405, { steps: 6 });
      await viewer.waitForFunction((strokeId) => {
        const live = window.__SESSION_RUNTIME__!.boardStore.getState().liveStrokes[String(strokeId)];
        return (live?.pts.length ?? 0) > 18;
      }, id, { timeout: 2_000 });
      await drawer.mouse.up();
      await expect.poll(() => strokes(viewer).then((lines) => lines.some((line) => line.id === id))).toBe(true);
    }
  } finally {
    await close();
  }
});

test('native shapes edit, resize, style, move, endpoint, delete and undo identically on both boards', async ({ browser }) => {
  const { t, l, close } = await pair(browser);
  try {
    await resetStudioZoom(t);
    for (const [key, name, x, y] of [
      ['r', 'rectangle', 430, 240], ['o', 'ellipse', 650, 240], ['g', 'triangle', 870, 240],
      ['a', 'arrow', 430, 450], ['Shift+A', 'line', 650, 450],
    ] as const) {
      await draw(t, key, x, y, 140, 100, true);
      await expect(l.getByRole('img', { name, exact: true })).toBeVisible();
    }
    expect((await objects(t)).map(o => o.kind)).toEqual(['shape', 'shape', 'shape', 'arrow', 'arrow']);
    const rectangle = t.getByRole('img', { name: 'rectangle', exact: true });
    const rectId = (await rectangle.getAttribute('data-object-id'))!;
    await rectangle.dblclick();
    const label = 'This deliberately long label must fit within the rectangle';
    await t.getByRole('textbox', { name: 'Shape label' }).fill(label);
    await t.getByRole('textbox', { name: 'Shape label' }).press('Enter');
    await expect(l.getByRole('img', { name: 'rectangle', exact: true }).locator('text')).toHaveText(label);
    expect(await rectangle.locator('text').evaluate(node => {
      const label = node.getBoundingClientRect(), parent = node.closest('[data-object-id]')!.getBoundingClientRect();
      return label.width < parent.width && Math.abs((label.left + label.right) / 2 - (parent.left + parent.right) / 2) < 1;
    })).toBe(true);
    await rectangle.click();
    const before = (await objects(t)).find(o => o.id === rectId)!;
    const handle = (await t.getByTestId(`resize-handle-${rectId}`).boundingBox())!;
    await t.mouse.move(handle.x + 4, handle.y + 4); await t.mouse.down();
    await t.mouse.move(handle.x + 70, handle.y + 45, { steps: 8 }); await t.mouse.up();
    await expect.poll(async () => (await objects(l)).find(o => o.id === rectId)!.w).toBeGreaterThan(before.w + 50);
    const resized = (await objects(t)).find(o => o.id === rectId)!;
    await t.keyboard.press('Control+z');
    await expect.poll(async () => (await objects(l)).find(o => o.id === rectId)!.w).toBeCloseTo(before.w);
    await t.keyboard.press('Control+Shift+z');
    await expect.poll(async () => (await objects(l)).find(o => o.id === rectId)!.w).toBeCloseTo(resized.w);
    await t.getByTestId('opt-colour').click();
    await t.getByRole('dialog', { name: 'Colour' }).getByRole('button', { name: 'Red', exact: true }).click();
    await t.getByTestId('opt-fill').click();
    await t.getByRole('dialog', { name: 'Fill' }).getByRole('button', { name: 'Blue', exact: true }).click();
    await expect.poll(async () => (await objects(l)).find(o => o.id === rectId)).toMatchObject({ stroke: '#dc2626', fill: '#2563eb' });
    await rectangle.hover(); const box = (await rectangle.boundingBox())!;
    await t.mouse.move(box.x + 30, box.y + 30); await t.mouse.down();
    await t.mouse.move(box.x + 60, box.y + 65, { steps: 5 }); await t.mouse.up();
    await expect.poll(async () => (await objects(l)).find(o => o.id === rectId)!.x).toBeGreaterThan(resized.x + 20);
    const arrow = t.getByRole('img', { name: 'arrow', exact: true });
    await arrow.click(); const arrowId = (await arrow.getAttribute('data-object-id'))!;
    const end = (await t.getByTestId(`arrow-end-${arrowId}`).boundingBox())!;
    const beforeArrow = (await objects(t)).find(o => o.id === arrowId)!;
    await t.mouse.move(end.x + 3, end.y + 3); await t.mouse.down();
    await t.mouse.move(end.x + 65, end.y + 25, { steps: 6 }); await t.mouse.up();
    await expect.poll(async () => (await objects(l)).find(o => o.id === arrowId)!.w).toBeGreaterThan(beforeArrow.w + 40);
    await expect.poll(() => t.evaluate(() => window.__SESSION_RUNTIME__!.transport.getUnackedCount())).toBe(0);
    await t.keyboard.press('Control+z');
    await expect.poll(async () => (await objects(l)).find(o => o.id === arrowId)!.w).toBeCloseTo(beforeArrow.w);
    await t.keyboard.press('Delete'); await expect(l.getByRole('img', { name: 'arrow', exact: true })).toHaveCount(0);
    await t.keyboard.press('Control+z'); await expect(l.getByRole('img', { name: 'arrow', exact: true })).toBeVisible();
    await expect.poll(() => objects(l)).toEqual(await objects(t));
  } finally { await close(); }
});

test('highlighter is shared and erasable; paused pen snaps a clean ellipse and Shift constrains a line', async ({ browser }) => {
  const { t, l, close } = await pair(browser);
  try {
    await resetStudioZoom(t);
    await t.getByTestId('tool-pen').click();
    await t.getByTestId('opt-overflow').click();
    await expect(t.getByRole('switch', { name: 'Snap shapes' })).toBeChecked();
    await t.keyboard.press('Escape');
    await t.getByTestId('tool-highlighter').click();
    await t.getByTestId('opt-colour').click();
    for (const color of ['Yellow', 'Green', 'Pink', 'Blue']) await expect(t.getByRole('button', { name: `${color} highlighter` })).toBeVisible();
    await t.keyboard.press('Escape');
    const hostView = await view(t);
    await expect.poll(() => l.evaluate(v => { const s = window.__SESSION_RUNTIME__!.boardStore.getState(); return Math.abs(s.camera.scale - Math.min(s.viewport.width / v.w, s.viewport.height / v.h)); }, hostView)).toBeLessThan(.00001);
    await draw(l, 'm', 500, 360, 250, 0);
    await expect.poll(async () => (await strokes(t))[0]?.tool).toBe('highlighter');
    expect((await strokes(l))[0]!.width * (await camera(l)).scale).toBeCloseTo(24);
    // Pixel opacity is measured from the actual transparent stroke canvas.
    for (const page of [t, l]) {
      await expect.poll(() => page.getByTestId('stroke-canvas').evaluate(canvas => {
        const c = canvas as HTMLCanvasElement, state = window.__SESSION_RUNTIME__!.boardStore.getState(), stroke = state.strokes[0]!;
        const wx = (stroke.pts[0]! + stroke.pts[stroke.pts.length - 2]!) / 2, wy = stroke.pts[1]!;
        return c.getContext('2d')!.getImageData(Math.round((wx * state.camera.scale + state.camera.tx) * devicePixelRatio), Math.round((wy * state.camera.scale + state.camera.ty) * devicePixelRatio), 1, 1).data[3];
      })).toBeGreaterThan(80);
    }
    await draw(t, 'e', 620, 320, 0, 90);
    await expect.poll(async () => (await strokes(l)).length).toBe(2);
    expect((await strokes(l)).every(s => s.tool === 'highlighter')).toBe(true);
    await t.keyboard.press('p');
    await t.mouse.move(960, 400); await t.mouse.down();
    for (let i = 1; i <= 48; i++) {
      const angle = i / 48 * Math.PI * 2, noise = 1 + Math.sin(i * 7) * .02;
      await t.mouse.move(880 + 80 * Math.cos(angle) * noise, 400 + 80 * Math.sin(angle) * noise);
    }
    await t.waitForTimeout(600); await t.mouse.up();
    await expect.poll(async () => (await strokes(l)).length).toBe(3);
    const ellipse = (await strokes(l)).at(-1)!;
    expect(ellipse.pts).toHaveLength(130);
    const xs = ellipse.pts.filter((_, i) => i % 2 === 0), ys = ellipse.pts.filter((_, i) => i % 2 === 1);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const rx = (Math.max(...xs) - Math.min(...xs)) / 2, ry = (Math.max(...ys) - Math.min(...ys)) / 2;
    expect(Math.max(...xs.map((x, i) => Math.abs(((x - cx) / rx) ** 2 + ((ys[i]! - cy) / ry) ** 2 - 1)))).toBeLessThan(.005);
    await draw(t, 'p', 500, 580, 180, 50, true);
    await expect.poll(async () => (await strokes(l)).length).toBe(4);
    const line = (await strokes(l)).at(-1)!.pts;
    expect(line).toHaveLength(4);
    expect(Math.atan2(line[3]! - line[1]!, line[2]! - line[0]!) * 180 / Math.PI).toBeCloseTo(15);
    await expect.poll(() => strokes(l)).toEqual(await strokes(t));
    await t.getByTestId('learner-access-popover').click(); await t.getByTestId('toggle-learner-draw').click(); await t.keyboard.press('Escape');
    await expect(l.getByRole('button', { name: 'Highlighter', exact: true })).toBeDisabled();
  } finally { await close(); }
});

test('signals arrive within one second, remain pending until ACK, respect cooldown and show all moods', async ({ browser }) => {
  const { t, l, close } = await pair(browser, false);
  try {
    await t.getByRole('button', { name: 'Media settings', exact: true }).click();
    await t.getByRole('switch', { name: 'Signal sounds' }).click(); await t.keyboard.press('Escape');
    await l.getByRole('button', { name: 'Quick signals', exact: true }).click();
    for (const label of ['Happy', 'Okay', 'Sad', 'Tired']) await expect(l.getByRole('button', { name: label, exact: true })).toBeVisible();
    await l.getByRole('button', { name: 'I need help', exact: true }).click();
    await expect(t.getByRole('status').filter({ hasText: 'Learner · I need help' })).toBeVisible({ timeout: 1000 });
    await expect(l.getByTestId('signal-pending-help')).toBeVisible();
    await expect(l.getByRole('button', { name: 'I need help', exact: true })).toBeDisabled();
    await t.getByRole('button', { name: 'Got it', exact: true }).click();
    await expect(l.getByTestId('signal-pending-help')).toHaveCount(0);
    await expect(l.getByRole('button', { name: 'I need help', exact: true })).toBeEnabled({ timeout: 4000 });
    await l.getByRole('button', { name: 'Happy', exact: true }).click();
    const mood = t.locator('.session-signal-chip').getByRole('img', { name: 'Happy' });
    await expect(mood).toBeVisible({ timeout: 1000 });
    await expect.poll(() => mood.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(t.locator('.session-signal-chip')).not.toContainText('Happy');
    await t.getByRole('button', { name: 'Got it', exact: true }).click();
    await expect(l.getByTestId('signal-pending-mood')).toHaveCount(0);
    await t.getByRole('button', { name: 'Signal history', exact: true }).click();
    await expect(t.getByRole('list', { name: 'Signal history' }).getByRole('listitem')).toHaveCount(2);
    await expect(t.getByRole('list', { name: 'Signal history' })).toContainText('Acknowledged');
    await expect(t.getByRole('list', { name: 'Signal history' }).getByRole('img', { name: 'Happy' })).toBeVisible();
  } finally { await close(); }
});

test('waiting learner cannot send a classroom signal', async ({ browser }) => {
  const { l, close } = await pair(browser, false, false);
  try {
    expect(await l.evaluate(() => new Promise<string>(resolve => {
      const rt = window.__SESSION_RUNTIME__!;
      const unsubscribe = rt.transport.onMessage(msg => {
        if (msg.type === 'error') { unsubscribe(); resolve(msg.payload.code); }
      });
      rt.send('learner', 'ephemeral', { topic: 'signal', data: { kind: 'help' } });
    }))).toBe('ERR_NOT_ADMITTED');
    await expect(l.getByRole('button', { name: 'Quick signals', exact: true })).toHaveCount(0);
  } finally { await close(); }
});

test('zoom presets and keys converge, force free mode and exactly match a different learner viewport', async ({ browser }) => {
  const { t, l, close } = await pair(browser);
  try {
    await resetStudioZoom(t);
    for (const [label, scale] of [['50%', .5], ['200%', 2], ['Reset zoom to 100 percent', 1]] as const) {
      await t.getByRole('button', { name: 'Zoom presets', exact: true }).click();
      await t.getByRole('button', { name: label, exact: true }).click(); await t.keyboard.press('Escape');
      await expect.poll(async () => (await camera(t)).scale).toBeCloseTo(scale);
    }
    const initial = await view(t);
    await t.keyboard.press('+'); await expect.poll(async () => (await camera(t)).scale).toBeCloseTo(1.25);
    expect((await view(t)).cx).toBeCloseTo(initial.cx); expect((await view(t)).cy).toBeCloseTo(initial.cy);
    await t.keyboard.press('-'); await expect.poll(async () => (await camera(t)).scale).toBeCloseTo(1);
    await draw(t, 'r', 650, 300, 150, 90);
    await t.keyboard.press('2'); await expect.poll(async () => (await camera(t)).scale).toBeGreaterThan(1);
    await t.keyboard.press('1'); await t.waitForTimeout(280);
    await t.keyboard.press('0'); await expect.poll(async () => (await camera(t)).scale).toBeCloseTo(1);
    await t.getByTestId('learner-access-popover').click();
    await t.getByTestId('toggle-learner-view').click(); await t.keyboard.press('Escape');
    await l.evaluate(() => { const board = window.__SESSION_RUNTIME__!.boardStore.getState(); board.panBy(400, 200); board.zoomAt(600, 300, .6); board.setLearnerMovedAway(true); });
    const before = await camera(t);
    await t.getByRole('button', { name: 'Bring learner here', exact: true }).click();
    await expect.poll(() => camera(l)).toEqual(before);
    await expect(l.getByTestId('board-toast')).toContainText('trainer brought you');
    expect(await l.evaluate(() => window.__SESSION_RUNTIME__!.boardStore.getState().learnerMovedAway)).toBe(false);
    await l.setViewportSize({ width: 844, height: 390 });
    await l.evaluate(() => { const b = window.__SESSION_RUNTIME__!.boardStore.getState(); b.panBy(220, -40); b.setLearnerMovedAway(true); window.__SESSION_RUNTIME__!.viewSync.notifyLearnerViewChanged(); });
    await l.waitForTimeout(150);
    const target = await view(l);
    await t.getByRole('button', { name: 'Zoom presets', exact: true }).click();
    await t.getByRole('button', { name: "Match learner's view", exact: true }).click(); await t.keyboard.press('Escape');
    await expect.poll(async () => {
      const actual = await view(t); return Math.max(...(['cx', 'cy', 'w', 'h'] as const).map(key => Math.abs(actual[key] - target[key])));
    }).toBeLessThan(.5);
    await t.keyboard.press('0'); await expect.poll(async () => (await camera(t)).scale).toBeCloseTo(1);
  } finally { await close(); }
});
