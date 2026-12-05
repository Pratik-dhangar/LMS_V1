import type { StoreApi } from 'zustand/vanilla';
import type { BoardObject, Stroke, StrokeFragment } from '@live-session-studio/protocol';
import type { BoardState } from './boardStore';
import type { HistoryEntry } from './history';
import type { SendRelayFn } from './viewSync';

export function sendObjectAdd(
  store: StoreApi<BoardState>,
  obj: BoardObject,
  send: SendRelayFn,
  recordHistory = true,
): BoardObject {
  const s = store.getState();
  const added = s.optimisticAddObject(obj);
  send(s.role, 'object_add', { obj: added });
  if (recordHistory && s.role === 'trainer') {
    s.history.push({ kind: 'object_add', obj: { ...added } });
    s.syncHistoryCounts();
  }
  return added;
}

export function sendObjectUpdate(
  store: StoreApi<BoardState>,
  id: string,
  patch: Record<string, unknown>,
  send: SendRelayFn,
): BoardObject | null {
  const s = store.getState();
  const existing = s.replica.getObject(id);
  if (!existing) return null;
  const baseRev = existing.rev;
  const updated = s.optimisticUpdateObject(id, patch);
  if (!updated) return null;
  send(s.role, 'object_update', { id, rev: baseRev, patch });
  return updated;
}

export function updateObjectWithHistory(store: StoreApi<BoardState>, id: string, patch: Record<string, unknown>, send: SendRelayFn) {
  const state = store.getState();
  const object = state.replica.getObject(id);
  if (!object || state.role !== 'trainer') return;
  const original = object as unknown as Record<string, unknown>;
  const beforePatch = Object.fromEntries(Object.keys(patch).map((key) => [key, original[key] ?? null]));
  const updated = sendObjectUpdate(store, id, patch, send);
  if (updated) {
    state.history.push({ kind: 'object_update', id, expectedRev: updated.rev + 1, beforePatch, afterPatch: patch });
    state.syncHistoryCounts();
  }
}

export function sendObjectDelete(
  store: StoreApi<BoardState>,
  id: string,
  send: SendRelayFn,
): void {
  const s = store.getState();
  if (s.role !== 'trainer') return;
  if (s.replica.getObject(id)?.kind === 'bucket') {
    sendBucketDelete(s, id, send);
    return;
  }
  const deleted = s.optimisticDelete(id);
  if (!deleted) return;
  send('trainer', 'object_delete', { id });
  if (deleted.kind === 'object') {
    s.history.push({ kind: 'object_delete', itemKind: 'object', obj: { ...(deleted.prev as BoardObject) } });
  } else {
    const prevStroke = deleted.prev as Stroke;
    s.history.push({ kind: 'object_delete', itemKind: 'stroke', stroke: { ...prevStroke, pts: [...prevStroke.pts] } });
  }
  s.syncHistoryCounts();
}

function sendBucketDelete(
  state: BoardState,
  id: string,
  send: SendRelayFn,
  entry?: Extract<HistoryEntry, { kind: 'bucket_delete' | 'object_add' }>,
) {
  if (state.history.beginBucketDelete(id, entry)) {
    state.syncHistoryCounts();
    send('trainer', 'object_delete', { id });
  }
}

function restoreBucketItems(ids: string[], send: SendRelayFn) {
  for (let offset = 0; offset < ids.length; offset += 2000) {
    send('trainer', 'restore', { ids: ids.slice(offset, offset + 2000), includeObjects: true });
  }
}

export function sendClearBoard(
  store: StoreApi<BoardState>,
  scope: 'strokes' | 'objects' | 'all',
  send: SendRelayFn,
): void {
  const s = store.getState();
  if (s.role !== 'trainer') return;
  const prevStrokes = s.strokes.map((st) => ({
    id: st.id,
    pts: [...st.pts],
    color: st.color,
    width: st.width,
    author: st.author,
      tool: st.tool,
  }));
  const prevObjects = s.objects.map((o) => ({ ...o }));
  s.optimisticClear(scope);
  send('trainer', 'clear', { scope });
  s.history.push({ kind: 'clear', scope, strokes: prevStrokes, objects: prevObjects });
  s.syncHistoryCounts();
}

export function sendStrokeEdit(store: StoreApi<BoardState>, cuts: ReadonlyMap<string, number[][]>, send: SendRelayFn) {
  const state = store.getState();
  if (state.role !== 'trainer' || !cuts.size) return;
  const removeIds = Array.from(cuts.keys());
  const fragments: StrokeFragment[] = [];
  for (const [sourceId, parts] of cuts) {
    for (const pts of parts) fragments.push({ sourceId, pts, id: crypto.randomUUID() });
  }
  send('trainer', 'stroke_edit', { removeIds, fragments });
  state.history.push({ kind: 'eraser', removedIds: removeIds, fragmentIds: fragments.map(({ id }) => id) });
  state.syncHistoryCounts();
}

export function performUndo(store: StoreApi<BoardState>, send: SendRelayFn): boolean {
  const s = store.getState();
  if (s.role !== 'trainer') return false;
  const entry = s.history.popUndo();
  if (!entry) return false;

  if (entry.kind === 'stroke_add') {
    s.optimisticDelete(entry.stroke.id);
    send('trainer', 'object_delete', { id: entry.stroke.id });
  } else if (entry.kind === 'object_add') {
    if (entry.obj.kind === 'bucket') {
      sendBucketDelete(s, entry.obj.id, send, entry);
    } else {
      s.optimisticDelete(entry.obj.id);
      send('trainer', 'object_delete', { id: entry.obj.id });
    }
  } else if (entry.kind === 'bucket_delete') {
    restoreBucketItems(entry.removedIds, send);
  } else if (entry.kind === 'object_delete') {
    if (entry.itemKind === 'object') {
      s.optimisticAddObject(entry.obj);
      send('trainer', 'object_add', { obj: entry.obj });
    } else {
      s.commitLiveStroke(
        entry.stroke.id,
        entry.stroke.pts,
        entry.stroke.color,
        entry.stroke.width,
        entry.stroke.author,
        entry.stroke.tool,
      );
      send('trainer', 'stroke_commit', {
        id: entry.stroke.id,
        pts: entry.stroke.pts,
        color: entry.stroke.color,
        width: entry.stroke.width,
        tool: entry.stroke.tool,
      });
    }
  } else if (entry.kind === 'object_update') {
    const current = s.replica.getObject(entry.id);
    if (!current || current.rev > entry.expectedRev) {
      s.setToastMessage('Skipped undo: object was modified by peer.');
      s.syncHistoryCounts();
      return false;
    }
    const updated = s.optimisticUpdateObject(entry.id, entry.beforePatch);
    if (updated) {
      send('trainer', 'object_update', {
        id: entry.id,
        rev: current.rev,
        patch: entry.beforePatch,
      });
      entry.expectedRev = current.rev + 1;
    }
  } else if (entry.kind === 'eraser') {
    send('trainer', 'stroke_edit', { removeIds: entry.fragmentIds, restoreIds: entry.removedIds });
  } else if (entry.kind === 'clear') {
    const ids: string[] = [];
    if (entry.scope === 'strokes' || entry.scope === 'all') {
      for (const st of entry.strokes) ids.push(st.id);
    }
    if (entry.scope === 'objects' || entry.scope === 'all') {
      for (const obj of entry.objects) ids.push(obj.id);
    }
    if (ids.length > 0) {
      s.optimisticRestore(ids);
      send('trainer', 'restore', { ids });
    }
  }

  s.syncHistoryCounts();
  return true;
}

export function performRedo(store: StoreApi<BoardState>, send: SendRelayFn): boolean {
  const s = store.getState();
  if (s.role !== 'trainer') return false;
  const entry = s.history.popRedo();
  if (!entry) return false;

  if (entry.kind === 'stroke_add') {
    s.commitLiveStroke(
      entry.stroke.id,
      entry.stroke.pts,
      entry.stroke.color,
      entry.stroke.width,
      entry.stroke.author,
      entry.stroke.tool,
    );
    send('trainer', 'stroke_commit', {
      id: entry.stroke.id,
      pts: entry.stroke.pts,
      color: entry.stroke.color,
      width: entry.stroke.width,
      tool: entry.stroke.tool,
    });
  } else if (entry.kind === 'object_add') {
    if (entry.removedIds) {
      restoreBucketItems(entry.removedIds, send);
    } else {
      s.optimisticAddObject(entry.obj);
      send('trainer', 'object_add', { obj: entry.obj });
    }
  } else if (entry.kind === 'bucket_delete') {
    sendBucketDelete(s, entry.id, send, entry);
  } else if (entry.kind === 'object_delete') {
    const id = entry.itemKind === 'object' ? entry.obj.id : entry.stroke.id;
    s.optimisticDelete(id);
    send('trainer', 'object_delete', { id });
  } else if (entry.kind === 'object_update') {
    const current = s.replica.getObject(entry.id);
    if (!current || current.rev > entry.expectedRev) {
      s.setToastMessage('Skipped redo: object was modified by peer.');
      s.syncHistoryCounts();
      return false;
    }
    const updated = s.optimisticUpdateObject(entry.id, entry.afterPatch);
    if (updated) {
      send('trainer', 'object_update', {
        id: entry.id,
        rev: current.rev,
        patch: entry.afterPatch,
      });
      entry.expectedRev = current.rev + 1;
    }
  } else if (entry.kind === 'eraser') {
    send('trainer', 'stroke_edit', { removeIds: entry.removedIds, restoreIds: entry.fragmentIds });
  } else if (entry.kind === 'clear') {
    s.optimisticClear(entry.scope);
    send('trainer', 'clear', { scope: entry.scope });
  }

  s.syncHistoryCounts();
  return true;
}
