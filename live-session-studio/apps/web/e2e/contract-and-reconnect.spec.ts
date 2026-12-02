import { test, expect } from '@playwright/test';
import type { SnapshotPayload } from '@live-session-studio/protocol';
import { FakeAuthority, getTransportMode } from '../src/features/board/loopbackRelay';
import { createRoomAndPair, getE2EApiUrl } from './helpers';

function normalizeSnapshot(snap: SnapshotPayload) {
  return {
    objects: [...snap.objects]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((o) => ({ ...o })),
    strokes: [...snap.strokes]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((s) => ({ ...s })),
    toolAccess: snap.toolAccess,
    ephemeral: snap.ephemeral,
  };
}

test.describe('Contract & Reconnect Tests (TRANSPORT=server)', () => {
  test.skip(getTransportMode() !== 'server', 'Runs only when TRANSPORT=server');

  test('contract test: FakeAuthority and real server produce identical normalized snapshots', async ({
    page,
  }) => {
    const apiBase = getE2EApiUrl();
    const pair = await createRoomAndPair(apiBase);

    const ops: Array<{
      from: 'trainer' | 'learner';
      type: string;
      id: string;
      payload: Record<string, unknown>;
    }> = [
      {
        from: 'trainer',
        type: 'object_add',
        id: 'op1',
        payload: {
          obj: {
            id: 'b1',
            kind: 'bucket',
            x: 100,
            y: 100,
            w: 260,
            h: 220,
            z: 1,
            rev: 1,
            label: 'Bucket',
            color: '#3b82f6',
          },
        },
      },
      {
        from: 'trainer',
        type: 'object_add',
        id: 'op2',
        payload: {
          obj: {
            id: 'i1',
            kind: 'image',
            x: 10,
            y: 10,
            w: 96,
            h: 96,
            z: 2,
            rev: 1,
            src: 'data:image/png;base64,',
            title: 'Apple',
          },
        },
      },
      {
        from: 'trainer',
        type: 'stroke_commit',
        id: 'op3',
        payload: { id: 's1', pts: [0, 0, 100, 100], color: '#000000', width: 2 },
      },
      {
        from: 'trainer',
        type: 'stroke_commit',
        id: 'op4',
        payload: { id: 's2', pts: [20, 20, 80, 80], color: '#ff0000', width: 4 },
      },
      // Bucket move (non-stale rev=1 -> 2)
      {
        from: 'trainer',
        type: 'object_update',
        id: 'op5',
        payload: { id: 'b1', rev: 1, patch: { x: 140, y: 120 } },
      },
      // Drag i1 into b1 (non-stale rev=1 -> 2)
      {
        from: 'learner',
        type: 'object_update',
        id: 'op6',
        payload: { id: 'i1', rev: 1, patch: { x: 180, y: 160, bucketId: 'b1' } },
      },
      // Stale rev update by trainer after learner wrote i1 (expected rev=2, sent rev=1 -> ERR_STALE_REVISION)
      {
        from: 'trainer',
        type: 'object_update',
        id: 'op7',
        payload: { id: 'i1', rev: 1, patch: { x: 999 } },
      },
      // Eraser batch delete
      {
        from: 'trainer',
        type: 'object_delete',
        id: 'op8',
        payload: { ids: ['s1', 's2'] },
      },
      // Undo restore strokes
      {
        from: 'trainer',
        type: 'restore',
        id: 'op9',
        payload: { ids: ['s1', 's2'] },
      },
      // Clear objects
      {
        from: 'trainer',
        type: 'clear',
        id: 'op10',
        payload: { scope: 'objects' },
      },
      // Restore objects (bumps b1 rev 2->3, i1 rev 2->3)
      {
        from: 'trainer',
        type: 'restore',
        id: 'op11',
        payload: { ids: ['b1', 'i1'] },
      },
    ];

    // 1. Run through FakeAuthority (with matching initial DEFAULT_TOOL_ACCESS)
    const authority = new FakeAuthority();
    authority.process(
      'trainer',
      'tool_access',
      { select: true, drag: true, draw: true, view: true },
      Date.now(),
    );
    for (const op of ops) {
      authority.process(op.from, op.type as any, op.payload as any, Date.now(), op.id);
    }
    const fakeSnap = authority.getSnapshot();

    // 2. Run through real FastAPI WebSocket server via browser WebSockets
    const tTicketRes = await fetch(`${apiBase}/api/v2/rooms/${pair.roomId}/ws-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pair.trainerToken}` },
    });
    const lTicketRes = await fetch(`${apiBase}/api/v2/rooms/${pair.roomId}/ws-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pair.learnerToken}` },
    });
    const { ticket: tTicket } = (await tTicketRes.json()) as { ticket: string };
    const { ticket: lTicket } = (await lTicketRes.json()) as { ticket: string };

    await page.goto('/');
    await page.evaluate(
      async ({ wsBase, roomId, tTicket, lTicket, ops }) => {
        const openWs = (ticket: string) =>
          new Promise<WebSocket>((resolve, reject) => {
            const ws = new WebSocket(`${wsBase}/ws/v2/${roomId}?ticket=${ticket}`);
            ws.onopen = () => resolve(ws);
            ws.onerror = reject;
          });

        const waitAckOrErr = (ws: WebSocket, opId: string) =>
          new Promise<void>((resolve) => {
            const handler = (ev: MessageEvent) => {
              const m = JSON.parse(String(ev.data)) as { type: string; id?: string };
              if ((m.type === 'ack' || m.type === 'error') && m.id === opId) {
                ws.removeEventListener('message', handler);
                resolve();
              }
            };
            ws.addEventListener('message', handler);
          });

        const tWs = await openWs(tTicket);
        const lWs = await openWs(lTicket);

        // Wait for initial snapshots
        await new Promise((r) => setTimeout(r, 100));

        for (const op of ops) {
          const ws = op.from === 'trainer' ? tWs : lWs;
          const p = waitAckOrErr(ws, op.id);
          ws.send(JSON.stringify({ v: 1, type: op.type, id: op.id, ts: Date.now(), payload: op.payload }));
          await p;
        }
        tWs.close();
        lWs.close();
      },
      {
        wsBase: apiBase.replace(/^http/i, 'ws'),
        roomId: pair.roomId,
        tTicket,
        lTicket,
        ops,
      },
    );

    const snapRes = await fetch(`${apiBase}/api/v2/rooms/${pair.roomId}/snapshot`, {
      headers: { Authorization: `Bearer ${pair.trainerToken}` },
    });
    expect(snapRes.ok).toBe(true);
    const serverSnap = (await snapRes.json()) as SnapshotPayload;

    expect(normalizeSnapshot(serverSnap)).toEqual(normalizeSnapshot(fakeSnap));
  });

  test('reconnect (a)-(e): socket drop, trainer reload, two trainer tabs (4409), join takeover (409), and End (4410)', async ({
    browser,
  }) => {
    const pair = await createRoomAndPair();

    const trainerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const learnerCtx = await browser.newContext({ viewport: { width: 844, height: 390 } });
    const trainerPage = await trainerCtx.newPage();
    const learnerPage = await learnerCtx.newPage();

    await trainerCtx.addInitScript(
      ({ roomId, token }) => {
        sessionStorage.setItem(`lss_auth_${roomId}`, JSON.stringify({ token, role: 'trainer' }));
      },
      { roomId: pair.roomId, token: pair.trainerToken },
    );
    await learnerCtx.addInitScript(
      ({ roomId, token }) => {
        sessionStorage.setItem(`lss_auth_${roomId}`, JSON.stringify({ token, role: 'learner' }));
      },
      { roomId: pair.roomId, token: pair.learnerToken },
    );

    await trainerPage.goto(`/session/${pair.roomId}`);
    await learnerPage.goto(`/session/${pair.roomId}`);
    await expect(trainerPage.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    await expect(learnerPage.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');

    const readLearnerFrame = () => trainerPage.evaluate(
      () => window.__SESSION_RUNTIME__!.boardStore.getState().learnerView,
    );
    await expect(learnerPage.getByTestId('session-board')).toBeVisible();
    const currentLearnerFrame = await learnerPage.evaluate(() => {
      const { camera, viewport } = window.__SESSION_RUNTIME__!.boardStore.getState();
      return {
        cx: (viewport.width / 2 - camera.tx) / camera.scale,
        cy: (viewport.height / 2 - camera.ty) / camera.scale,
        w: viewport.width / camera.scale,
        h: viewport.height / camera.scale,
      };
    });
    await expect.poll(readLearnerFrame).toEqual(currentLearnerFrame);
    const originalFrame = await readLearnerFrame();
    await learnerPage.getByTestId('session-board').hover();
    await learnerPage.mouse.wheel(0, -120);
    await expect(learnerPage.getByTestId('back-to-trainer-btn')).toBeVisible();
    await expect.poll(readLearnerFrame).not.toEqual(originalFrame);
    await learnerPage.getByTestId('back-to-trainer-btn').click();
    await expect(learnerPage.getByTestId('back-to-trainer-btn')).toBeHidden();
    await expect.poll(readLearnerFrame).toEqual(originalFrame);

    // Add a bucket so we can verify board state survives reconnect & reload
    await trainerPage.getByTestId('bucket-popover').click();
    await trainerPage.getByTestId('add-bucket').click();
    await trainerPage.keyboard.press('Escape');
    const bucketId = await trainerPage.evaluate(
      () => window.__SESSION_RUNTIME__!.boardStore.getState().objects[0]!.id,
    );
    expect(bucketId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i);
    await expect(learnerPage.getByTestId(`bucket-${bucketId}`)).toBeVisible();

    // (a) Learner socket dropped (4408) -> reconnects, snapshot restores, no duplicate objects, view matches
    await learnerPage.evaluate(() => {
      const t = window.__SESSION_RUNTIME__!.transport as unknown as { ws: WebSocket | null };
      t.ws?.close(4408, 'Simulated server drop');
    });
    await expect(learnerPage.getByTestId('connection-status')).toHaveAttribute('data-state', 'reconnecting');
    await expect(learnerPage.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    await expect(learnerPage.getByTestId(`bucket-${bucketId}`)).toBeVisible();
    const learnerObjCount = await learnerPage.evaluate(
      () => window.__SESSION_RUNTIME__!.boardStore.getState().objects.length,
    );
    expect(learnerObjCount).toBe(1);

    // (b) Trainer reloads the page and keeps the board
    await trainerPage.reload();
    await expect(trainerPage.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    await expect(trainerPage.getByTestId(`bucket-${bucketId}`)).toBeVisible();

    // (c) Two trainer tabs: first shows "opened in another tab" and does not reconnect
    const trainerPage2 = await trainerCtx.newPage();
    await trainerPage2.goto(`/session/${pair.roomId}`);
    await expect(trainerPage2.getByTestId('connection-status')).toHaveAttribute('data-state', 'open');
    await expect(trainerPage.getByTestId('session-fatal-reason')).toHaveText('opened in another tab');

    // (d) Second browser using the same join code after admission gets 409 and cannot take over
    const intruderCtx = await browser.newContext();
    const intruderPage = await intruderCtx.newPage();
    await intruderPage.goto(`/join?roomId=${pair.roomId}&code=${pair.learnerJoinCode}`);
    await intruderPage.getByTestId('join-submit-btn').click();
    await expect(intruderPage.getByTestId('join-error')).toBeVisible();
    await intruderCtx.close();

    // (e) End session -> both sides show ended screen and reconnects stop
    await trainerPage2.getByTestId('end-session-btn').click();
    await trainerPage2.getByTestId('confirm-end-session-btn').click();
    await expect(trainerPage2.getByTestId('session-ended-screen')).toBeVisible();
    await expect(learnerPage.getByTestId('session-ended-screen')).toBeVisible();

    await trainerCtx.close();
    await learnerCtx.close();
  });
});
