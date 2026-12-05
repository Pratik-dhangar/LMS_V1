import { expect, it } from 'vitest';
import { HISTORY_MAX_ENTRIES, HistoryManager, type HistoryEntry } from './history';

it('applies late mutation ACKs to the active history entry even after undo or redo', () => {
  const history = new HistoryManager();
  const first: Extract<HistoryEntry, { kind: 'object_update' }> = {
    kind: 'object_update', id: 'rectangle', expectedRev: 2, beforePatch: { w: 100 }, afterPatch: { w: 200 },
  };
  history.push(first);
  expect(history.popUndo()).toBe(first);
  history.noteAck('rectangle', 4);
  expect(first.expectedRev).toBe(4);
  expect(history.popRedo()).toBe(first);
  history.noteAck('rectangle', 5);
  expect(first.expectedRev).toBe(5);
  const next = { ...first, expectedRev: 6, beforePatch: { w: 200 }, afterPatch: { w: 300 } };
  history.push(next);
  history.noteAck('rectangle', 7);
  expect(next.expectedRev).toBe(7);
  expect(first.expectedRev).toBe(5);
});

it('drops acknowledgement references when entries are evicted from bounded history', () => {
  const history = new HistoryManager();
  const first: Extract<HistoryEntry, { kind: 'object_update' }> = {
    kind: 'object_update', id: 'evicted', expectedRev: 2, beforePatch: { w: 1 }, afterPatch: { w: 2 },
  };
  history.push(first);
  for (let i = 0; i < HISTORY_MAX_ENTRIES; i++) history.push({ ...first, id: `other-${i}` });
  expect(history.getUndoCount()).toBe(HISTORY_MAX_ENTRIES);
  history.noteAck('evicted', 9);
  expect(first.expectedRev).toBe(2);
});
