import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ProtocolMessage, Role } from '@live-session-studio/protocol';
import type { StoreApi } from 'zustand/vanilla';
import { createBoardStore, type BoardState } from './boardStore';
import { toView } from './camera';
import { LoopbackRelay } from './loopbackRelay';
import { VIEW_THROTTLE_MS, ViewSyncController } from './viewSync';

function assertBoardsConverged(
  leaderStore: StoreApi<BoardState>,
  followerStore: StoreApi<BoardState>,
): void {
  const ls = leaderStore.getState();
  const fs = followerStore.getState();
  const leaderView = toView(ls.camera, ls.viewport.width, ls.viewport.height);
  const followerView = toView(fs.camera, fs.viewport.width, fs.viewport.height);

  expect(Math.abs(followerView.cx - leaderView.cx)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(followerView.cy - leaderView.cy)).toBeLessThanOrEqual(0.5);

  const expectedScale = Math.min(
    fs.viewport.width / leaderView.w,
    fs.viewport.height / leaderView.h,
  );
  const relErr = Math.abs(fs.camera.scale - expectedScale) / expectedScale;
  expect(relErr).toBeLessThanOrEqual(0.001);
}

describe('ViewSyncController (Lamport vc convergence)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('throttles view_update to ~30/sec plus a trailing update with constant gesture vc', () => {
    let clock = 1000;
    const trainerStore = createBoardStore({ width: 1440, height: 900, role: 'trainer' });
    const sent: Array<{ from: Role; type: string; vc?: number }> = [];

    const sync = new ViewSyncController({
      store: trainerStore,
      role: 'trainer',
      now: () => clock,
      send: (from, type, p) => {
        const vc = type === 'view_update' ? (p as { vc?: number }).vc : undefined;
        sent.push({ from, type, vc });
      },
    });

    sync.notifyLocalGestureStart();
    for (let i = 0; i < 10; i++) {
      clock += 2;
      trainerStore.getState().panBy(5, 0);
      sync.notifyLocalGestureMove();
    }
    const updates1 = sent.filter((m) => m.type === 'view_update');
    expect(updates1.length).toBe(1);
    expect(updates1[0]?.vc).toBe(1);

    clock += 5;
    sync.notifyLocalGestureEnd();
    const updates2 = sent.filter((m) => m.type === 'view_update');
    expect(updates2.length).toBe(2);
    expect(updates2[1]?.vc).toBe(1);
    sync.dispose();
  });

  it('applying a remote view never sends a view_update back', () => {
    const clock = 1000;
    const trainerStore = createBoardStore({ width: 1440, height: 900, role: 'trainer' });
    const sent: ProtocolMessage[] = [];

    const sync = new ViewSyncController({
      store: trainerStore,
      role: 'trainer',
      now: () => clock,
      send: (from, type, payload) => {
        sent.push({ v: 1, type, ts: clock, from, payload } as ProtocolMessage);
      },
    });

    sync.handleIncoming({
      v: 1,
      type: 'view_update',
      ts: clock,
      from: 'learner',
      payload: { cx: 200, cy: 100, w: 1200, h: 800, vc: 5 },
    });

    expect(sent.filter((m) => m.type === 'view_update').length).toBe(0);
    const applied = toView(trainerStore.getState().camera, 1440, 900);
    expect(applied.cx).toBeCloseTo(200, 1);
    expect(applied.cy).toBeCloseTo(100, 1);
    sync.dispose();
  });

  it('discards a pending remote view with lower vc and sends the final local view', () => {
    let clock = 5000;
    const trainerStore = createBoardStore({ width: 1440, height: 900, role: 'trainer' });
    const sent: ProtocolMessage[] = [];
    const sync = new ViewSyncController({
      store: trainerStore,
      role: 'trainer',
      now: () => clock,
      send: (from, type, payload) => {
        sent.push({ v: 1, type, ts: clock, from, payload } as ProtocolMessage);
      },
    });

    // Local gesture starts -> vc = 1
    trainerStore.getState().panBy(100, 0);
    sync.notifyLocalGestureStart();
    const camDuring = { ...trainerStore.getState().camera };

    // Remote arrives with lower vc=0 -> buffered, then discarded on gesture end
    sync.handleIncoming({
      v: 1,
      type: 'view_update',
      ts: 999999,
      from: 'learner',
      payload: { cx: -500, cy: -500, w: 1000, h: 600, vc: 0 },
    });
    expect(trainerStore.getState().camera).toEqual(camDuring);

    clock = 5050;
    const sentBeforeEnd = sent.length;
    sync.notifyLocalGestureEnd();
    expect(trainerStore.getState().camera).toEqual(camDuring);
    expect(sent.length).toBe(sentBeforeEnd + 1);
    sync.dispose();
  });

  it('applies a pending remote view with higher vc after the local gesture ends', () => {
    let clock = 5000;
    const trainerStore = createBoardStore({ width: 1440, height: 900, role: 'trainer' });
    const sent: ProtocolMessage[] = [];
    const sync = new ViewSyncController({
      store: trainerStore,
      role: 'trainer',
      now: () => clock,
      send: (from, type, payload) => {
        sent.push({ v: 1, type, ts: clock, from, payload } as ProtocolMessage);
      },
    });

    // Local gesture starts -> vc = 1
    trainerStore.getState().panBy(50, 0);
    sync.notifyLocalGestureStart();
    const sentBeforeEnd = sent.length;

    // Remote arrives with higher vc=3 during active gesture
    sync.handleIncoming({
      v: 1,
      type: 'view_update',
      ts: 1, // Even with an older wall-clock ts, higher vc wins!
      from: 'learner',
      payload: { cx: -300, cy: 150, w: 1000, h: 600, vc: 3 },
    });

    clock = 5020;
    sync.notifyLocalGestureEnd();
    const viewAfter = toView(trainerStore.getState().camera, 1440, 900);
    expect(viewAfter.cx).toBeCloseTo(-300, 1);
    expect(viewAfter.cy).toBeCloseTo(150, 1);
    // Must not echo local view back when applying pending remote view
    expect(sent.length).toBe(sentBeforeEnd);
    sync.dispose();
  });

  it('breaks equal vc ties in favour of the trainer', () => {
    const clock = 2000;
    const trainerStore = createBoardStore({ width: 1440, height: 900, role: 'trainer' });
    const learnerStore = createBoardStore({ width: 844, height: 390, role: 'learner' });
    learnerStore.getState().setToolAccess({ view: true });

    const trainerSync = new ViewSyncController({
      store: trainerStore,
      role: 'trainer',
      now: () => clock,
      send: () => {},
    });
    const learnerSync = new ViewSyncController({
      store: learnerStore,
      role: 'learner',
      now: () => clock,
      send: () => {},
    });

    // Both start & end gestures at vc = 1
    trainerStore.getState().panBy(200, 0);
    trainerSync.notifyLocalGestureStart();
    trainerSync.notifyLocalGestureEnd();

    learnerStore.getState().panBy(-200, 0);
    learnerSync.notifyLocalGestureStart();
    learnerSync.notifyLocalGestureEnd();

    const tView = { ...toView(trainerStore.getState().camera, 1440, 900), vc: 1 };
    const lView = { ...toView(learnerStore.getState().camera, 844, 390), vc: 1 };

    // Trainer ignores learner's tie update
    trainerSync.handleIncoming({ v: 1, type: 'view_update', ts: clock, from: 'learner', payload: lView });
    // Learner accepts trainer's tie update
    learnerSync.handleIncoming({ v: 1, type: 'view_update', ts: clock, from: 'trainer', payload: tView });

    assertBoardsConverged(trainerStore, learnerStore);

    trainerSync.dispose();
    learnerSync.dispose();
  });

  it('reconnecting client adopts the snapshot view and vc', () => {
    const learnerStore = createBoardStore({ width: 844, height: 390, role: 'learner' });
    learnerStore.getState().setToolAccess({ view: true });

    const sent: Array<{ vc?: number }> = [];
    const learnerSync = new ViewSyncController({
      store: learnerStore,
      role: 'learner',
      send: (_f, type, p) => {
        if (type === 'view_update') sent.push({ vc: (p as { vc?: number }).vc });
      },
    });

    learnerSync.handleIncoming({
      v: 1,
      type: 'snapshot',
      ts: 1000,
      from: 'trainer',
      payload: {
        objects: [],
        strokes: [],
        view: { cx: 420, cy: -180, w: 1440, h: 900, vc: 12 },
        toolAccess: { select: true, drag: true, draw: true, view: true },
        rev: 5,
        ephemeral: {},
      },
    });

    const v = toView(learnerStore.getState().camera, 844, 390);
    expect(v.cx).toBeCloseTo(420, 1);
    expect(v.cy).toBeCloseTo(-180, 1);
    expect(learnerSync.getViewClock()).toBe(12);
    expect(sent.length).toBe(0);

    // Next local gesture increments from snapshot's vc (12 -> 13)
    learnerStore.getState().panBy(30, 0);
    learnerSync.notifyLocalGestureStart();
    learnerSync.notifyLocalGestureEnd();
    expect(learnerSync.getViewClock()).toBe(13);
    expect(sent[0]?.vc).toBe(13);

    learnerSync.dispose();
  });

  it('enforces follow vs free mode on learner and always emits view_info', () => {
    const relay = new LoopbackRelay(0);
    const trainerStore = createBoardStore({ width: 1440, height: 900, role: 'trainer' });
    const learnerStore = createBoardStore({ width: 844, height: 390, role: 'learner' });

    const trainerMsgs: ProtocolMessage[] = [];
    const trainerSync = new ViewSyncController({
      store: trainerStore,
      role: 'trainer',
      send: (f, t, p, ts) => relay.send(f, t, p, ts),
    });
    const learnerSync = new ViewSyncController({
      store: learnerStore,
      role: 'learner',
      send: (f, t, p, ts) => relay.send(f, t, p, ts),
    });

    const u1 = relay.subscribe('trainer', (m) => {
      trainerMsgs.push(m);
      trainerSync.handleIncoming(m);
    });
    const u2 = relay.subscribe('learner', (m) => {
      learnerSync.handleIncoming(m);
    });

    trainerStore.getState().panBy(150, -80);
    trainerSync.notifyLocalGestureStart();
    trainerSync.notifyLocalGestureEnd();

    vi.advanceTimersByTime(VIEW_THROTTLE_MS + 5);
    expect(trainerMsgs.some((m) => m.type === 'ephemeral' && m.payload.topic === 'view_info')).toBe(true);
    expect(trainerStore.getState().learnerView).not.toBeNull();
    expect(learnerStore.getState().learnerMovedAway).toBe(false);
    assertBoardsConverged(trainerStore, learnerStore);

    // Free mode: learner pans away -> backToTrainerView restores lastTrainerView
    relay.send('trainer', 'tool_access', { select: true, drag: true, draw: true, view: true });
    learnerStore.getState().panBy(-300, 120);
    learnerSync.notifyLocalGestureStart();
    learnerSync.notifyLocalGestureEnd();
    expect(learnerStore.getState().learnerMovedAway).toBe(true);
    assertBoardsConverged(learnerStore, trainerStore);

    learnerSync.backToTrainerView();
    expect(learnerStore.getState().learnerMovedAway).toBe(false);

    u1();
    u2();
    trainerSync.dispose();
    learnerSync.dispose();
    relay.dispose();
  });

  for (const learnerClockOffsetMs of [5000, -5000] as const) {
    it(`converges identically when learner Date.now() is offset by ${learnerClockOffsetMs} ms`, () => {
      let baseClock = 100_000;
      const relay = new LoopbackRelay(120);
      const trainerStore = createBoardStore({ width: 1440, height: 900, role: 'trainer' });
      const learnerStore = createBoardStore({ width: 844, height: 390, role: 'learner' });
      learnerStore.getState().setToolAccess({ view: true });

      const trainerSync = new ViewSyncController({
        store: trainerStore,
        role: 'trainer',
        now: () => baseClock,
        send: (f, t, p) => relay.send(f, t, p, baseClock),
      });
      const learnerSync = new ViewSyncController({
        store: learnerStore,
        role: 'learner',
        now: () => baseClock + learnerClockOffsetMs,
        send: (f, t, p) => relay.send(f, t, p, baseClock + learnerClockOffsetMs),
      });

      const u1 = relay.subscribe('trainer', (m) => trainerSync.handleIncoming(m));
      const u2 = relay.subscribe('learner', (m) => learnerSync.handleIncoming(m));

      // Scenario 1: Trainer pans, learner pans 80 ms later -> both end on learner's view
      trainerStore.getState().panBy(120, 40);
      trainerSync.notifyLocalGestureStart();
      trainerSync.notifyLocalGestureEnd();

      baseClock += 80;
      vi.advanceTimersByTime(80);
      learnerStore.getState().panBy(90, -50);
      learnerSync.notifyLocalGestureStart();
      learnerSync.notifyLocalGestureEnd();

      baseClock += 400;
      vi.advanceTimersByTime(400);
      // Both have vc=1 at 120 ms latency; trainer wins the tie regardless of +/-5s wall clock offset
      assertBoardsConverged(trainerStore, learnerStore);

      // Scenario 1b (sequential): Learner pans after seeing trainer vc=1 -> learner gets vc=2 and wins
      learnerStore.getState().panBy(90, -50);
      learnerSync.notifyLocalGestureStart();
      learnerSync.notifyLocalGestureEnd();

      baseClock += 200;
      vi.advanceTimersByTime(200);
      assertBoardsConverged(learnerStore, trainerStore);

      // Scenario 2: Learner zooms, trainer pans 80 ms later -> both end on trainer's view
      learnerStore.getState().zoomAt(422, 195, 1.4);
      learnerSync.notifyLocalGestureStart();
      learnerSync.notifyLocalGestureEnd();

      baseClock += 80;
      vi.advanceTimersByTime(80);
      trainerStore.getState().panBy(-150, 70);
      trainerSync.notifyLocalGestureStart();
      trainerSync.notifyLocalGestureEnd();

      baseClock += 400;
      vi.advanceTimersByTime(400);
      assertBoardsConverged(trainerStore, learnerStore);

      u1();
      u2();
      trainerSync.dispose();
      learnerSync.dispose();
      relay.dispose();
    });
  }
});
