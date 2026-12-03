import { describe, it, expect } from 'vitest';
import type { BucketObj, ImageObj, Stroke } from '@live-session-studio/protocol';
import {
  performRedo,
  performUndo,
  sendClearBoard,
  sendObjectAdd,
  sendObjectDelete,
  sendObjectUpdate,
  sendStrokeEdit,
} from './boardActions';
import { createBoardStore } from './boardStore';
import {
  BUCKET_MIN_CELL_SIZE,
  clampBucketMove,
  clampBucketResize,
  computeBucketLayout,
  computeReleasedPositions,
  findContainingBucket,
  findCollectionBucket,
  findFirstFreeBucketSpot,
  rectsOverlap,
} from './bucketLayout';
import { computeStrokeBounds } from './camera';
import { clipStrokes } from './eraser';
import { FakeAuthority, LoopbackRelay } from './loopbackRelay';
import { BoardReplica, type BoardStroke } from './replica';

function makeBucket(id: string, x: number, y: number, w = 260, h = 220, z = 1): BucketObj {
  return { id, kind: 'bucket', x, y, w, h, z, rev: 1, label: id, color: '#3b82f6' };
}

function makeImg(id: string, x = 0, y = 0, w = 80, h = 80, bucketId: string | null = null): ImageObj {
  return { id, kind: 'image', x, y, w, h, z: 2, rev: 1, src: 'data:image/png;base64,', bucketId };
}

function makeStroke(id: string, pts: number[], width = 4): BoardStroke {
  return {
    id,
    pts,
    color: '#f43f5e',
    width,
    author: 'trainer',
    bounds: computeStrokeBounds(pts, width),
  };
}

describe('Bucket layout, containment, and overlap prevention', () => {
  it('fills from bottom-left upward and scales cells on resize', () => {
    const smallBucket = makeBucket('b1', 0, 0, 200, 180);
    const items = [makeImg('i1'), makeImg('i2'), makeImg('i3'), makeImg('i4')];
    const smallLayout = computeBucketLayout(smallBucket, items);

    expect(smallLayout.placements.length).toBe(4);
    const p0 = smallLayout.placements[0]!;
    const p1 = smallLayout.placements[1]!;
    const p2 = smallLayout.placements[2]!;
    // Bottom-left first, then right, then row above
    expect(p0.x).toBeLessThan(p1.x);
    expect(p0.y).toBe(p1.y);
    expect(p2.y).toBeLessThan(p0.y);

    // Enlarging the bucket increases cell size
    const largeBucket = makeBucket('b1', 0, 0, 420, 380);
    const largeLayout = computeBucketLayout(largeBucket, items);
    expect(largeLayout.cellSize).toBeGreaterThan(smallLayout.cellSize);

    // Shrinking below capacity clamps at BUCKET_MIN_CELL_SIZE (18) and overflows
    const tinyBucket = makeBucket('b1', 0, 0, 100, 90);
    const manyItems = Array.from({ length: 20 }, (_, i) => makeImg(`m${i}`));
    const tinyLayout = computeBucketLayout(tinyBucket, manyItems);
    expect(tinyLayout.cellSize).toBe(BUCKET_MIN_CELL_SIZE);
    expect(tinyLayout.placements.length).toBe(20);
  });

  it('detects containment and releases items next to deleted bucket', () => {
    const b1 = makeBucket('b1', 100, 100, 200, 200, 1);
    const b2 = makeBucket('b2', 150, 150, 200, 200, 2);
    expect(findContainingBucket(200, 200, [b1, b2])?.id).toBe('b2');
    expect(findContainingBucket(110, 110, [b1, b2])?.id).toBe('b1');
    expect(findContainingBucket(50, 50, [b1, b2])).toBeNull();
    expect(findCollectionBucket({ x: 104, y: 140 }, { x: 30, y: 120, w: 80, h: 40 }, [b1])?.id).toBe('b1');
    expect(findCollectionBucket({ x: 60, y: 140 }, { x: 40, y: 120, w: 80, h: 40 }, [b1])?.id).toBe('b1');
    expect(findCollectionBucket({ x: 60, y: 140 }, { x: 20, y: 120, w: 80, h: 40 }, [b1])).toBeNull();

    const released = computeReleasedPositions(b1, [makeImg('i1'), makeImg('i2')]);
    expect(released[0]!.x).toBeGreaterThan(b1.x + b1.w);
    expect(released[1]!.y).toBeGreaterThan(released[0]!.y);
  });

  it('finds non-overlapping free spots and clamps move/resize at bucket edges', () => {
    const view = { cx: 0, cy: 0, w: 1000, h: 700 };
    const existing = [makeBucket('b1', -480, -330, 260, 220)];
    const spot = findFirstFreeBucketSpot(view, existing, 260, 220, 20);
    expect(rectsOverlap({ x: spot.x, y: spot.y, w: 260, h: 220 }, existing[0]!)).toBe(false);

    // Moving b2 right into b1 stops at b1.x - b2.w
    const b1 = makeBucket('b1', 300, 0, 200, 200);
    const b2 = makeBucket('b2', 0, 0, 200, 200);
    const moved = clampBucketMove('b2', 250, 0, 200, 200, 0, 0, [b1, b2]);
    expect(moved.x).toBe(100);
    expect(rectsOverlap({ x: moved.x, y: moved.y, w: 200, h: 200 }, b1)).toBe(false);

    // Resizing b2 into b1 stops at b1.x
    const resized = clampBucketResize('b2', 0, 0, 400, 200, 120, 100, [b1, b2]);
    expect(resized.w).toBe(300);
    expect(rectsOverlap({ x: 0, y: 0, w: resized.w, h: resized.h }, b1)).toBe(false);
  });
});

describe('Vector eraser hit-testing', () => {
  it('handles near miss, thick stroke radius, and zoom independence', () => {
    const thin = makeStroke('thin', [0, 0, 100, 0], 2);
    const thick = makeStroke('thick', [0, 100, 100, 100], 30);

    // At scale=1, radius for thin = 12 + 1 = 13. Distance 15 is a near miss.
    expect(clipStrokes([50, 15, 60, 15], [thin], 12).has('thin')).toBe(false);
    // Distance 12 is a hit.
    expect(clipStrokes([50, 12, 60, 12], [thin], 12).has('thin')).toBe(true);

    // Thick stroke (width=30 -> half=15, total radius=27): distance 25 hits!
    expect(clipStrokes([50, 125, 60, 125], [thick], 12).has('thick')).toBe(true);

    // Zoomed out to scale=0.25 -> 12/0.25 + 1 = 49 world units! Distance 40 now hits thin.
    expect(clipStrokes([50, 40, 60, 40], [thin], 12 / 0.25).has('thin')).toBe(true);
  });

  it('cuts both ends of a fast swipe, retains untouched ink, and removes a covered dot', () => {
    const line = makeStroke('line', [250, -26, 250, 26], 2);
    const dot = makeStroke('dot', [50, 0, 50, 0], 2);
    const parts = clipStrokes([0, 0, 500, 0], [line, dot], 12);
    expect(parts.get('line')).toEqual([[250, -26, 250, -13], [250, 13, 250, 26]]);
    expect(parts.get('dot')).toEqual([]);
  });
});

describe('Replica, FakeAuthority, and Undo/Redo', () => {
  it('reconciles acks and ERR_STALE_REVISION with server object', () => {
    const replica = new BoardReplica();
    const img = makeImg('o1', 10, 20);
    replica.applyLocalObjectAdd(img);
    replica.applyLocalObjectUpdate('o1', { x: 50 });
    expect(replica.getPendingCount('o1')).toBe(2);

    replica.applyAck({ id: 'o1', rev: 1 });
    replica.applyAck({ id: 'o1', rev: 2 });
    expect(replica.getObject('o1')?.rev).toBe(2);
    expect(replica.hasPendingOps('o1')).toBe(false);

    // Stale revision replaces local object with server's authoritative obj
    replica.applyLocalObjectUpdate('o1', { x: 999 });
    const serverObj = { ...img, x: 333, rev: 5 };
    replica.applyError(
      { code: 'ERR_STALE_REVISION', message: 'stale', data: { obj: serverObj } },
      'o1',
    );
    expect(replica.getObject('o1')?.x).toBe(333);
    expect(replica.getObject('o1')?.rev).toBe(5);
    expect(replica.hasPendingOps('o1')).toBe(false);
  });

  it('supports undo and redo for add, update, delete, eraser, clear, and peer-modified skip', () => {
    const authority = new FakeAuthority();
    const relay = new LoopbackRelay(0, { authority });
    const trainerStore = createBoardStore({
      width: 1440,
      height: 900,
      role: 'trainer',
      withDemoObjects: false,
    });
    const learnerStore = createBoardStore({
      width: 844,
      height: 390,
      role: 'learner',
      withDemoObjects: false,
    });

    const send = (from: 'trainer' | 'learner', type: any, payload: any, ts?: number) => {
      relay.send(from, type, payload, ts);
    };

    const u1 = relay.subscribe('trainer', (m) => trainerStore.getState().applyRemoteMessage(m));
    const u2 = relay.subscribe('learner', (m) => learnerStore.getState().applyRemoteMessage(m));

    // 1. Add object + undo + redo
    const img = makeImg('img1', 10, 20);
    sendObjectAdd(trainerStore, img, send);
    expect(learnerStore.getState().objects.length).toBe(1);

    performUndo(trainerStore, send);
    expect(trainerStore.getState().objects.length).toBe(0);
    expect(learnerStore.getState().objects.length).toBe(0);

    performRedo(trainerStore, send);
    expect(trainerStore.getState().objects.length).toBe(1);
    expect(learnerStore.getState().objects.length).toBe(1);

    // 2. Update object + undo + redo
    const beforeRev = trainerStore.getState().replica.getObject('img1')!.rev;
    sendObjectUpdate(trainerStore, 'img1', { x: 200 }, send);
    trainerStore.getState().history.push({
      kind: 'object_update',
      id: 'img1',
      expectedRev: beforeRev + 1,
      beforePatch: { x: 10 },
      afterPatch: { x: 200 },
    });
    performUndo(trainerStore, send);
    expect(learnerStore.getState().replica.getObject('img1')?.x).toBe(10);
    performRedo(trainerStore, send);
    expect(learnerStore.getState().replica.getObject('img1')?.x).toBe(200);

    // 3. Peer modifies same object -> trainer undo skips with toast
    send('trainer', 'tool_access', { select: true, drag: true, draw: true, view: false });
    const learnerCur = learnerStore.getState().replica.getObject('img1')!;
    send('learner', 'object_update', { id: 'img1', rev: learnerCur.rev, patch: { x: 444 } });
    const didUndo = performUndo(trainerStore, send);
    expect(didUndo).toBe(false);
    expect(trainerStore.getState().toastMessage).toContain('modified by peer');
    expect(trainerStore.getState().replica.getObject('img1')?.x).toBe(444);

    // 4. Delete object + undo
    sendObjectDelete(trainerStore, 'img1', send);
    expect(learnerStore.getState().objects.length).toBe(0);
    performUndo(trainerStore, send);
    expect(learnerStore.getState().objects.length).toBe(1);

    // 5. Eraser + undo
    const stroke: Stroke = { id: 's1', pts: [0, 0, 50, 50], color: '#000', width: 2, author: 'trainer' };
    learnerStore.getState().beginLiveStroke(stroke.id, stroke.color, stroke.width, 'trainer', stroke.pts);
    trainerStore.getState().commitLiveStroke('s1', stroke.pts, stroke.color, stroke.width, 'trainer');
    send('trainer', 'stroke_commit', { id: 's1', pts: stroke.pts, color: stroke.color, width: stroke.width });
    expect(learnerStore.getState().liveStrokes).toEqual({});
    sendStrokeEdit(trainerStore, new Map([['s1', [[0, 0, 10, 10], [40, 40, 50, 50]]]]), send);
    expect(learnerStore.getState().strokes.length).toBe(2);
    performUndo(trainerStore, send);
    expect(learnerStore.getState().strokes.length).toBe(1);

    // 6. Clear + undo
    trainerStore.getState().beginLiveStroke('trainer-preview', stroke.color, stroke.width, 'learner', stroke.pts);
    learnerStore.getState().beginLiveStroke('learner-preview', stroke.color, stroke.width, 'learner', stroke.pts);
    sendClearBoard(trainerStore, 'all', send);
    expect(trainerStore.getState().liveStrokes).toEqual({});
    expect(learnerStore.getState().liveStrokes).toEqual({});
    expect(learnerStore.getState().objects.length).toBe(0);
    expect(learnerStore.getState().strokes.length).toBe(0);
    performUndo(trainerStore, send);
    expect(learnerStore.getState().objects.length).toBe(1);
    expect(learnerStore.getState().strokes.length).toBe(1);

    u1();
    u2();
    relay.dispose();
  });
});
