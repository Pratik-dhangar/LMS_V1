import { expect, it, vi } from 'vitest';
import { createBoardStore } from './boardStore';
import { performUndo, sendObjectAdd, sendObjectDelete, sendObjectUpdate } from './boardActions';

it('does not enqueue unsent drag previews or apply a room ACK revision to a restored object', () => {
  const store = createBoardStore({ withDemoObjects: false });
  const send = vi.fn(), id = 'arrow';
  const ack = (rev: number) => store.getState().applyRemoteMessage({ v: 1, type: 'ack', ts: 0, payload: { id, rev } });
  sendObjectAdd(store, { id, kind: 'arrow', x: 0, y: 0, w: 100, h: 60, z: 1, rev: 1, dir: 'tl-br', head: 'end', stroke: '#123456', strokeWidth: 3 }, send);
  ack(8);
  for (let x = 1; x <= 20; x++) store.getState().previewObjectUpdate(id, { x });
  expect(store.getState().replica.getPendingCount(id)).toBe(0);
  sendObjectUpdate(store, id, { x: 20 }, send); ack(2);
  sendObjectDelete(store, id, send); ack(20);
  performUndo(store, send); ack(21);
  expect(store.getState().replica.getPendingCount(id)).toBe(0);
  expect(store.getState().replica.getObject(id)).toMatchObject({ x: 20, rev: 2 });
});
