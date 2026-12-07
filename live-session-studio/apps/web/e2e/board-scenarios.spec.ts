import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { FakeAuthority, getTransportMode } from '../src/features/board/loopbackRelay';
import { createRoomAndPair } from './helpers';

interface BridgedSession {
  mode: 'loopback' | 'server';
  authority: FakeAuthority;
  roomId?: string;
  apiBaseUrl?: string;
  trainerToken?: string;
  trainerContext: BrowserContext;
  learnerContext: BrowserContext;
  trainerPage: Page;
  learnerPage: Page;
}

async function createSession(browser: Browser): Promise<BridgedSession> {
  const mode = getTransportMode();
  const authority = new FakeAuthority();

  const trainerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const learnerContext = await browser.newContext({ viewport: { width: 844, height: 390 } });
  const trainerPage = await trainerContext.newPage();
  const learnerPage = await learnerContext.newPage();

  if (mode === 'loopback') {
    const dispatch = async (
      from: 'trainer' | 'learner',
      type: string,
      payload: Record<string, unknown>,
      ts?: number,
    ) => {
      const { toPeer, toSender } = authority.process(from, type as any, payload as any, ts ?? Date.now());
      const peerPage = from === 'trainer' ? learnerPage : trainerPage;
      const senderPage = from === 'trainer' ? trainerPage : learnerPage;
      if (toPeer) {
        await peerPage.evaluate((m) => window.__RECEIVE_MSG__?.(m), toPeer);
      }
      if (toSender) {
        await senderPage.evaluate((m) => window.__RECEIVE_MSG__?.(m), toSender);
      }
    };

    await trainerPage.exposeFunction('__NODE_SEND__', dispatch);
    await learnerPage.exposeFunction('__NODE_SEND__', dispatch);
    await trainerPage.addInitScript(() => {
      window.__BRIDGE_SEND__ = (from, type, payload, ts) => {
        void (window as unknown as { __NODE_SEND__: typeof dispatch }).__NODE_SEND__(
          from,
          type,
          payload,
          ts,
        );
      };
    });
    await learnerPage.addInitScript(() => {
      window.__BRIDGE_SEND__ = (from, type, payload, ts) => {
        void (window as unknown as { __NODE_SEND__: typeof dispatch }).__NODE_SEND__(
          from,
          type,
          payload,
          ts,
        );
      };
    });

    await trainerPage.goto('/harness?role=trainer');
    await learnerPage.goto('/harness?role=learner');
    await expect(trainerPage.getByTestId('desktop-board')).toBeVisible();
    await expect(learnerPage.getByTestId('phone-board')).toBeVisible();

    await trainerPage.evaluate(() => {
      window.__HARNESS_RUNTIME__?.trainerSync.notifyLocalGestureEnd();
    });
    await learnerPage.waitForTimeout(100);

    return { mode, authority, trainerContext, learnerContext, trainerPage, learnerPage };
  }

  // Server transport mode
  const pair = await createRoomAndPair();
  await trainerPage.addInitScript(
    ({ roomId, token }) => {
      sessionStorage.setItem(`lss_auth_${roomId}`, JSON.stringify({ token, role: 'trainer' }));
    },
    { roomId: pair.roomId, token: pair.trainerToken },
  );
  await learnerPage.addInitScript(
    ({ roomId, token }) => {
      sessionStorage.setItem(`lss_auth_${roomId}`, JSON.stringify({ token, role: 'learner' }));
    },
    { roomId: pair.roomId, token: pair.learnerToken },
  );

  await trainerPage.goto(`/session/${encodeURIComponent(pair.roomId)}`);
  await learnerPage.goto(`/session/${encodeURIComponent(pair.roomId)}`);
  await expect(trainerPage.getByTestId('session-board')).toBeVisible();
  await expect(learnerPage.getByTestId('session-board')).toBeVisible();

  // Wait for WS open and set initial toolAccess: select=false, drag=false, draw=false, view=false
  await expect(trainerPage.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
  await expect(learnerPage.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
  await trainerPage.evaluate(() => {
    const rt = window.__SESSION_RUNTIME__!;
    const init = { select: false, drag: false, draw: false, view: false };
    rt.boardStore.getState().setToolAccess(init);
    rt.send('trainer', 'tool_access', init);
    rt.viewSync.notifyLocalGestureEnd();
  });
  await learnerPage.waitForTimeout(150);

  return {
    mode,
    authority,
    roomId: pair.roomId,
    apiBaseUrl: pair.apiBaseUrl,
    trainerToken: pair.trainerToken,
    trainerContext,
    learnerContext,
    trainerPage,
    learnerPage,
  };
}

test.describe('Phase 3 Board Scenarios (2 contexts: 1440x900 Trainer & 844x390 Learner)', () => {
  test('runs scenarios 1 through 6 end-to-end', async ({ browser }) => {
    const session = await createSession(browser);
    const { mode, authority, trainerPage, learnerPage, trainerContext, learnerContext } = session;

    const trainerBoardTestId = mode === 'server' ? 'session-board' : 'desktop-board';
    const learnerSelectTestId = mode === 'server' ? 'tool-select' : 'learner-tool-select';

    const getTrainerObjects = () =>
      trainerPage.evaluate((m) => {
        const store =
          m === 'server'
            ? window.__SESSION_RUNTIME__!.boardStore
            : window.__HARNESS_RUNTIME__!.trainerStore;
        return store.getState().objects;
      }, mode);

    const getLearnerObjects = () =>
      learnerPage.evaluate((m) => {
        const store =
          m === 'server'
            ? window.__SESSION_RUNTIME__!.boardStore
            : window.__HARNESS_RUNTIME__!.learnerStore;
        return store.getState().objects;
      }, mode);

    const getTrainerStrokeCount = () =>
      trainerPage.evaluate((m) => {
        const store =
          m === 'server'
            ? window.__SESSION_RUNTIME__!.boardStore
            : window.__HARNESS_RUNTIME__!.trainerStore;
        return store.getState().strokes.length;
      }, mode);

    const getLearnerStrokeCount = () =>
      learnerPage.evaluate((m) => {
        const store =
          m === 'server'
            ? window.__SESSION_RUNTIME__!.boardStore
            : window.__HARNESS_RUNTIME__!.learnerStore;
        return store.getState().strokes.length;
      }, mode);

    try {
      // ---------------- SCENARIO 1 ----------------
      console.log(`[SCENARIO 1 (${mode})] Trainer adds bucket "Fruits" + Apple & Banana; learner drags both into bucket`);
      await trainerPage.getByTestId('tool-select').click();
      if (mode === 'server') await trainerPage.getByTestId('tool-insert').click();
      await trainerPage.getByTestId('add-bucket').click();
      if (mode === 'server') await trainerPage.keyboard.press('Escape');
      const bucketId = (await getTrainerObjects()).find((object) => object.kind === 'bucket')!.id;
      await expect(trainerPage.getByTestId(`bucket-${bucketId}`)).toBeVisible();

      // Rename bucket to "Fruits"
      await trainerPage.getByTestId(`bucket-label-${bucketId}`).dblclick();
      const renameInput = trainerPage.getByTestId(`bucket-rename-input-${bucketId}`);
      await renameInput.fill('Fruits');
      await renameInput.press('Enter');
      await expect(trainerPage.getByTestId(`bucket-label-${bucketId}`)).toHaveText('Fruits');
      await expect(learnerPage.getByTestId(`bucket-label-${bucketId}`)).toHaveText('Fruits');

      // Add Apple and Banana images
      if (mode === 'server') await trainerPage.getByRole('button', { name: 'Content', exact: true }).click();
      await trainerPage.getByTestId('add-image').click();
      const appleId = (await getTrainerObjects()).find((object) => object.kind === 'image')!.id;
      let bananaId = 'img_banana';
      if (mode === 'server') {
        await trainerPage.getByRole('button', { name: 'Banana', exact: true }).click();
        bananaId = (await getTrainerObjects()).find((object) => object.kind === 'image' && object.title === 'Banana')!.id;
      } else {
        await trainerPage.evaluate(() => {
          const { trainerStore: store, send } = window.__HARNESS_RUNTIME__!;
          const img = {
            id: 'img_banana',
            kind: 'image' as const,
            x: 240,
            y: -160,
            w: 96,
            h: 96,
            z: 5,
            rev: 1,
            src:
              'data:image/svg+xml;utf8,' +
              encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#facc15"/></svg>'),
            title: 'Banana',
          };
          store.getState().optimisticAddObject(img);
          send('trainer', 'object_add', { obj: img });
          store.getState().history.push({ kind: 'object_add', obj: { ...img } });
          store.getState().syncHistoryCounts();
        });
      }
      await expect(learnerPage.getByTestId(`object-${appleId}`)).toBeVisible();
      await expect(learnerPage.getByTestId(`object-${bananaId}`)).toBeVisible();

      // Enable select and drag for learner (free-view stays OFF)
      if (mode === 'server') {
        await trainerPage.getByRole('button', { name: 'Close panel' }).click();
        await trainerPage.getByTestId('learner-access-popover').click();
      }
      await trainerPage.getByTestId('toggle-learner-select').click();
      await trainerPage.getByTestId('toggle-learner-drag').click();
      if (mode === 'server') await trainerPage.keyboard.press('Escape');
      await learnerPage.getByTestId(learnerSelectTestId).click();

      const dragObjectToBucket = async (objTestId: string) => {
        const objBox = await learnerPage.getByTestId(objTestId).boundingBox();
        const bBox = await learnerPage.getByTestId(`bucket-${bucketId}`).boundingBox();
        expect(objBox).not.toBeNull();
        expect(bBox).not.toBeNull();
        const sx = objBox!.x + objBox!.width - 4;
        const sy = objBox!.y + objBox!.height / 2;
        const edgeX = bBox!.x + 6;
        const tx = bBox!.x + bBox!.width / 2 + objBox!.width / 2 - 4;
        const ty = bBox!.y + bBox!.height / 2;
        await learnerPage.mouse.move(sx, sy);
        await learnerPage.mouse.down();
        const id = objTestId.slice('object-'.length);
        await learnerPage.mouse.move(edgeX, ty, { steps: 5 });
        const atEdge = (await getLearnerObjects()).find((obj) => obj.id === id)!;
        expect(atEdge.bucketId ?? null).toBeNull();
        await learnerPage.mouse.move(tx, ty, { steps: 5 });
        await expect.poll(async () => (await getLearnerObjects()).find((obj) => obj.id === id)?.bucketId).toBe(bucketId);
        await expect.poll(async () => (await getTrainerObjects()).find((obj) => obj.id === id)?.bucketId).toBe(bucketId);
        await learnerPage.mouse.up();
      };

      await dragObjectToBucket(`object-${appleId}`);
      await dragObjectToBucket(`object-${bananaId}`);

      await expect(trainerPage.getByTestId(`bucket-count-${bucketId}`)).toHaveText('2');
      await expect(learnerPage.getByTestId(`bucket-count-${bucketId}`)).toHaveText('2');

      const [tObjs1, lObjs1] = await Promise.all([getTrainerObjects(), getLearnerObjects()]);
      expect(tObjs1.filter((o) => o.bucketId === bucketId).map((o) => o.id).sort()).toEqual([appleId, bananaId].sort());
      expect(lObjs1.filter((o) => o.bucketId === bucketId).map((o) => o.id).sort()).toEqual([appleId, bananaId].sort());
      console.log(`[SCENARIO 1 (${mode})] PASS`);

      // ---------------- SCENARIO 2 ----------------
      console.log(`[SCENARIO 2 (${mode})] Learner drags one item out; trainer updates; bucket count is 1`);
      {
        const objBox = await learnerPage.getByTestId(`object-${appleId}`).boundingBox();
        const bBox = await learnerPage.getByTestId(`bucket-${bucketId}`).boundingBox();
        const sx = objBox!.x + objBox!.width / 2;
        const sy = objBox!.y + objBox!.height / 2;
        const tx = bBox!.x + bBox!.width + 80;
        const ty = bBox!.y + 40;
        await learnerPage.mouse.move(sx, sy);
        await learnerPage.mouse.down();
        await learnerPage.mouse.move(tx, ty, { steps: 5 });
        await learnerPage.mouse.up();
      }
      await expect(trainerPage.getByTestId(`bucket-count-${bucketId}`)).toHaveText('1');
      await expect(learnerPage.getByTestId(`bucket-count-${bucketId}`)).toHaveText('1');
      console.log(`[SCENARIO 2 (${mode})] PASS`);

      // ---------------- SCENARIO 3 ----------------
      console.log(`[SCENARIO 3 (${mode})] Resizing bucket enlarges contained items; moving bucket moves them on both`);
      await trainerPage.getByTestId('tool-select').click();
      const beforeItemBoxT = await trainerPage.getByTestId(`object-${bananaId}`).boundingBox();
      const beforeItemBoxL = await learnerPage.getByTestId(`object-${bananaId}`).boundingBox();

      const handleBox = await trainerPage.getByTestId(`resize-handle-${bucketId}`).boundingBox();
      await trainerPage.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
      await trainerPage.mouse.down();
      await trainerPage.mouse.move(handleBox!.x + 120, handleBox!.y + 120, { steps: 4 });
      await trainerPage.mouse.up();

      await expect.poll(async () => {
        const b = await trainerPage.getByTestId(`object-${bananaId}`).boundingBox();
        return b?.width ?? 0;
      }).toBeGreaterThan(beforeItemBoxT!.width);
      await expect.poll(async () => {
        const b = await learnerPage.getByTestId(`object-${bananaId}`).boundingBox();
        return b?.width ?? 0;
      }).toBeGreaterThan(beforeItemBoxL!.width);

      const afterResizeBoxT = await trainerPage.getByTestId(`object-${bananaId}`).boundingBox();
      const afterResizeBoxL = await learnerPage.getByTestId(`object-${bananaId}`).boundingBox();

      const bucketBoxT = await trainerPage.getByTestId(`bucket-${bucketId}`).boundingBox();
      const moveStartX = bucketBoxT!.x + bucketBoxT!.width / 2;
      const moveStartY = bucketBoxT!.y + 12;
      await trainerPage.mouse.move(moveStartX, moveStartY);
      await trainerPage.mouse.down();
      await trainerPage.mouse.move(moveStartX + 100, moveStartY + 60, { steps: 4 });
      await trainerPage.mouse.up();

      await expect.poll(async () => {
        const b = await trainerPage.getByTestId(`object-${bananaId}`).boundingBox();
        return b?.x ?? 0;
      }).toBeGreaterThan(afterResizeBoxT!.x + 50);
      await expect.poll(async () => {
        const b = await learnerPage.getByTestId(`object-${bananaId}`).boundingBox();
        return b?.x ?? 0;
      }).toBeGreaterThan(afterResizeBoxL!.x + 20);
      console.log(`[SCENARIO 3 (${mode})] PASS`);

      // ---------------- SCENARIO 4 ----------------
      console.log(`[SCENARIO 4 (${mode})] Eraser splits strokes on both; undo and redo preserve both ends`);
      await trainerPage.getByTestId('tool-pen').click();
      const boardBoxT = await trainerPage.getByTestId(trainerBoardTestId).boundingBox();
      await trainerPage.mouse.move(boardBoxT!.x + 150, boardBoxT!.y + 700);
      await trainerPage.mouse.down();
      await trainerPage.mouse.move(boardBoxT!.x + 300, boardBoxT!.y + 700, { steps: 5 });
      await trainerPage.mouse.up();

      await expect.poll(getTrainerStrokeCount).toBe(1);
      await expect.poll(getLearnerStrokeCount).toBe(1);

      await trainerPage.getByTestId('tool-eraser').click();
      await trainerPage.mouse.move(boardBoxT!.x + 220, boardBoxT!.y + 680);
      await trainerPage.mouse.down();
      await trainerPage.mouse.move(boardBoxT!.x + 220, boardBoxT!.y + 720, { steps: 4 });
      await trainerPage.mouse.up();

      await expect.poll(getTrainerStrokeCount).toBe(2);
      await expect.poll(getLearnerStrokeCount).toBe(2);

      await trainerPage.getByTestId('undo-btn').click();
      await expect.poll(getTrainerStrokeCount).toBe(1);
      await expect.poll(getLearnerStrokeCount).toBe(1);

      await trainerPage.getByTestId('redo-btn').click();
      await expect.poll(getTrainerStrokeCount).toBe(2);
      await expect.poll(getLearnerStrokeCount).toBe(2);
      console.log(`[SCENARIO 4 (${mode})] PASS`);

      // ---------------- SCENARIO 5 ----------------
      console.log(`[SCENARIO 5 (${mode})] Learner resize/rename rejected; ERR_FORBIDDEN logged/toasted`);
      const errorsBefore = authority.errorLog.filter((e) => e.code === 'ERR_FORBIDDEN').length;
      await learnerPage.evaluate(({ mode: m, bucketId }) => {
        const rt =
          m === 'server'
            ? {
              store: window.__SESSION_RUNTIME__!.boardStore,
              send: window.__SESSION_RUNTIME__!.send,
            }
            : {
              store: window.__HARNESS_RUNTIME__!.learnerStore,
              send: window.__HARNESS_RUNTIME__!.send,
            };
        const bucket = rt.store.getState().replica.getObject(bucketId)!;
        rt.send('learner', 'object_update', {
          id: bucketId,
          rev: bucket.rev,
          patch: { label: 'Hacked', w: 999 },
        });
      }, { mode, bucketId });

      if (mode === 'server') {
        await expect(learnerPage.getByTestId('board-toast')).toBeVisible();
      } else {
        await learnerPage.waitForTimeout(50);
        const errorsAfter = authority.errorLog.filter((e) => e.code === 'ERR_FORBIDDEN').length;
        expect(errorsAfter).toBeGreaterThan(errorsBefore);
      }
      expect(await trainerPage.getByTestId(`bucket-label-${bucketId}`).textContent()).toBe('Fruits');
      expect(await learnerPage.getByTestId(`bucket-label-${bucketId}`).textContent()).toBe('Fruits');
      console.log(`[SCENARIO 5 (${mode})] PASS`);

      // ---------------- SCENARIO 6 ----------------
      console.log(`[SCENARIO 6 (${mode})] Late join: fresh learner board from snapshot matches`);
      const lateContext = await browser.newContext({ viewport: { width: 844, height: 390 } });
      const latePage = await lateContext.newPage();

      if (mode === 'server') {
        // Close old learner socket so the admitted learner can reconnect as a late-joining client
        const stored = await learnerPage.evaluate(
          (rid) => sessionStorage.getItem(`lss_auth_${rid}`),
          session.roomId!,
        );
        await learnerContext.close();
        await latePage.addInitScript(
          ({ rid, raw }) => {
            sessionStorage.setItem(`lss_auth_${rid}`, raw!);
          },
          { rid: session.roomId!, raw: stored },
        );
        await latePage.goto(`/session/${encodeURIComponent(session.roomId!)}`);
        await expect(latePage.getByTestId('session-board')).toBeVisible();
      } else {
        await latePage.goto('/harness?role=learner');
        await expect(latePage.getByTestId('phone-board')).toBeVisible();
        const snap = authority.getSnapshot();
        await latePage.evaluate((s) => {
          window.__RECEIVE_MSG__?.({
            v: 1,
            type: 'snapshot',
            ts: Date.now(),
            from: 'trainer',
            payload: s,
          });
        }, snap);
      }

      await expect(latePage.getByTestId(`bucket-label-${bucketId}`)).toHaveText('Fruits');
      await expect(latePage.getByTestId(`bucket-count-${bucketId}`)).toHaveText('1');
      const lateIds = await latePage.evaluate((m) => {
        const store =
          m === 'server'
            ? window.__SESSION_RUNTIME__!.boardStore
            : window.__HARNESS_RUNTIME__!.learnerStore;
        return store.getState().objects.map((o) => o.id).sort();
      }, mode);
      const trainerIds = (await getTrainerObjects()).map((o) => o.id).sort();
      expect(lateIds).toEqual(trainerIds);
      if (mode === 'server') {
        const contents = () => latePage.evaluate(() => {
          const { strokes, liveStrokes, objects } = window.__SESSION_RUNTIME__!.boardStore.getState();
          return [strokes.length, Object.keys(liveStrokes).length, objects.length];
        });
        await expect.poll(contents).toEqual([2, 0, trainerIds.length]);
        await trainerPage.getByTestId(`bucket-delete-${bucketId}`).click();
        for (const page of [trainerPage, latePage]) {
          await expect(page.getByTestId(`bucket-${bucketId}`)).toHaveCount(0);
          await expect(page.getByTestId(`object-${bananaId}`)).toHaveCount(0);
          await expect(page.getByTestId(`object-${appleId}`)).toBeVisible();
        }
        await latePage.reload();
        await expect(latePage.getByTestId('session-board')).toBeVisible();
        await expect.poll(contents).toEqual([2, 0, trainerIds.length - 2]);
        await trainerPage.getByTestId('undo-btn').click();
        await expect(latePage.getByTestId(`bucket-count-${bucketId}`)).toHaveText('1');
        await trainerPage.getByTestId('redo-btn').click();
        await expect(latePage.getByTestId(`object-${bananaId}`)).toHaveCount(0);
        await trainerPage.getByTestId('undo-btn').click();
        await expect(latePage.getByTestId(`bucket-count-${bucketId}`)).toHaveText('1');
        await trainerPage.getByTestId('tool-eraser').click();
        await trainerPage.getByTestId('opt-overflow').click();
        await trainerPage.getByRole('button', { name: 'Clear everything' }).click();
        await trainerPage.getByRole('dialog').getByRole('button', { name: 'Clear everything' }).click();
        await expect.poll(contents).toEqual([0, 0, 0]);
      }
      await lateContext.close();
      console.log(`[SCENARIO 6 (${mode})] PASS`);
    } finally {
      await trainerContext.close();
      await learnerContext.close().catch(() => { });
    }
  });
});
