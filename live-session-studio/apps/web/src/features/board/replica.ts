import type {
  AckPayload,
  BoardObject,
  ErrorPayload,
  ProtocolMessage,
  SnapshotPayload,
  Stroke,
} from '@live-session-studio/protocol';
import { computeStrokeBounds, type BBox } from './camera';

export interface BoardStroke extends Stroke {
  bounds: BBox;
}

export type PendingOp =
  | { kind: 'stroke_commit'; id: string; rollback?: () => void }
  | { kind: 'object_add'; id: string; rollback?: () => void }
  | { kind: 'object_update'; id: string; baseRev: number; patch: Record<string, unknown>; rollback?: () => void }
  | { kind: 'object_delete'; id: string; rollback?: () => void }
  | { kind: 'restore'; id: string; rollback?: () => void }
  | { kind: 'clear'; scope: 'strokes' | 'objects' | 'all'; rollback?: () => void };

export function toBoardStroke(stroke: Stroke): BoardStroke {
  return {
    ...stroke,
    bounds: computeStrokeBounds(stroke.pts, stroke.width),
  };
}

function cloneObject<T extends BoardObject>(obj: T): T {
  return { ...obj };
}

/**
 * Client-side authoritative replica for board strokes and objects.
 * Applies local changes optimistically, tracks pending ops per id,
 * reconciles `ack` and `ERR_STALE_REVISION`, and applies remote peer messages.
 */
export class BoardReplica {
  private strokes = new Map<string, BoardStroke>();
  private objects = new Map<string, BoardObject>();
  private deletedStrokes = new Map<string, BoardStroke>();
  private deletedObjects = new Map<string, BoardObject>();
  private pendingOps = new Map<string, PendingOp[]>();
  private roomRev = 0;

  getRoomRev(): number {
    return this.roomRev;
  }

  getStrokes(): BoardStroke[] {
    return Array.from(this.strokes.values());
  }

  getObjects(): BoardObject[] {
    return Array.from(this.objects.values()).sort((a, b) => a.z - b.z);
  }

  getObject(id: string): BoardObject | undefined {
    return this.objects.get(id);
  }

  getStroke(id: string): BoardStroke | undefined {
    return this.strokes.get(id);
  }

  hasPendingOps(id: string): boolean {
    const queue = this.pendingOps.get(id);
    return queue !== undefined && queue.length > 0;
  }

  getPendingCount(id: string): number {
    return this.pendingOps.get(id)?.length ?? 0;
  }

  private pushPending(id: string, op: PendingOp): void {
    const list = this.pendingOps.get(id);
    if (list) {
      list.push(op);
    } else {
      this.pendingOps.set(id, [op]);
    }
  }

  loadSnapshot(snapshot: SnapshotPayload): void {
    this.strokes.clear();
    this.objects.clear();
    this.deletedStrokes.clear();
    this.deletedObjects.clear();
    this.pendingOps.clear();
    this.roomRev = snapshot.rev;

    for (const s of snapshot.strokes) {
      this.strokes.set(s.id, toBoardStroke(s));
    }
    for (const obj of snapshot.objects) {
      this.objects.set(obj.id, cloneObject(obj));
    }
  }

  applyLocalStrokeCommit(stroke: Stroke): BoardStroke {
    const bs = toBoardStroke(stroke);
    this.strokes.set(bs.id, bs);
    this.pushPending(bs.id, { kind: 'stroke_commit', id: bs.id });
    return bs;
  }

  applyLocalObjectAdd(obj: BoardObject): BoardObject {
    const copy = cloneObject(obj);
    this.objects.set(copy.id, copy);
    this.pushPending(copy.id, { kind: 'object_add', id: copy.id });
    return copy;
  }

  applyLocalObjectUpdate(id: string, patch: Record<string, unknown>, trackPending = true): BoardObject | null {
    const existing = this.objects.get(id);
    if (!existing) return null;

    const snapshotBefore = cloneObject(existing);
    const baseRev = existing.rev;
    const updated = { ...existing } as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      if (k !== 'id' && k !== 'kind' && k !== 'rev') {
        updated[k] = v;
      }
    }
    const nextObj = updated as unknown as BoardObject;
    this.objects.set(id, nextObj);
    if (trackPending) this.pushPending(id, {
      kind: 'object_update',
      id,
      baseRev,
      patch: { ...patch },
      rollback: () => {
        this.objects.set(id, snapshotBefore);
      },
    });
    return nextObj;
  }

  applyLocalDelete(id: string): { kind: 'stroke' | 'object'; prev: BoardStroke | BoardObject } | null {
    const existingObj = this.objects.get(id);
    if (existingObj) {
      this.objects.delete(id);
      this.deletedObjects.set(id, cloneObject(existingObj));
      this.pushPending(id, {
        kind: 'object_delete',
        id,
        rollback: () => {
          this.deletedObjects.delete(id);
          this.objects.set(id, cloneObject(existingObj));
        },
      });
      return { kind: 'object', prev: cloneObject(existingObj) };
    }
    const existingStroke = this.strokes.get(id);
    if (existingStroke) {
      const copy: BoardStroke = { ...existingStroke, pts: [...existingStroke.pts] };
      this.strokes.delete(id);
      this.deletedStrokes.set(id, copy);
      this.pushPending(id, {
        kind: 'object_delete',
        id,
        rollback: () => {
          this.deletedStrokes.delete(id);
          this.strokes.set(id, copy);
        },
      });
      return { kind: 'stroke', prev: copy };
    }
    return null;
  }

  applyLocalDeleteMany(ids: readonly string[]): void {
    for (const id of ids) {
      const existingObj = this.objects.get(id);
      if (existingObj) {
        this.objects.delete(id);
        this.deletedObjects.set(id, cloneObject(existingObj));
      }
      const existingStroke = this.strokes.get(id);
      if (existingStroke) {
        this.strokes.delete(id);
        this.deletedStrokes.set(id, { ...existingStroke, pts: [...existingStroke.pts] });
      }
    }
    this.pushPending(`delete:${ids.length}`, { kind: 'object_delete', id: `delete:${ids.length}` });
  }

  applyLocalRestore(ids: readonly string[]): void {
    for (const id of ids) {
      const delObj = this.deletedObjects.get(id);
      if (delObj && !this.objects.has(id)) {
        this.deletedObjects.delete(id);
        this.objects.set(id, { ...delObj, rev: delObj.rev + 1 });
      }
      const delStroke = this.deletedStrokes.get(id);
      if (delStroke && !this.strokes.has(id)) {
        this.deletedStrokes.delete(id);
        this.strokes.set(id, { ...delStroke, pts: [...delStroke.pts] });
      }
    }
    this.pushPending(`restore:${ids.length}`, { kind: 'restore', id: `restore:${ids.length}` });
  }

  applyLocalClear(scope: 'strokes' | 'objects' | 'all'): void {
    if (scope === 'strokes' || scope === 'all') {
      for (const [id, st] of this.strokes.entries()) {
        this.deletedStrokes.set(id, { ...st, pts: [...st.pts] });
      }
      this.strokes.clear();
    }
    if (scope === 'objects' || scope === 'all') {
      for (const [id, obj] of this.objects.entries()) {
        this.deletedObjects.set(id, cloneObject(obj));
      }
      this.objects.clear();
    }
    this.pushPending(`clear:${scope}`, { kind: 'clear', scope });
  }

  applyAck(ack: AckPayload): void {
    this.roomRev = Math.max(this.roomRev, ack.rev);
    const queue = this.pendingOps.get(ack.id);
    const op = queue?.shift();
    if (queue && queue.length === 0) {
      this.pendingOps.delete(ack.id);
    }

    if (op?.kind === 'object_update') {
      const obj = this.objects.get(ack.id);
      if (obj && ack.rev > obj.rev) {
        this.objects.set(ack.id, { ...obj, rev: ack.rev });
      }
    }
  }

  applyError(err: ErrorPayload, targetId?: string): BoardObject | null {
    if (err.code === 'ERR_STALE_REVISION' && err.data && typeof err.data['obj'] === 'object' && err.data['obj'] !== null) {
      const serverObj = cloneObject(err.data['obj'] as BoardObject);
      this.objects.set(serverObj.id, serverObj);
      this.pendingOps.delete(serverObj.id);
      return serverObj;
    }

    if (targetId) {
      const queue = this.pendingOps.get(targetId);
      const failedOp = queue?.shift();
      if (queue && queue.length === 0) {
        this.pendingOps.delete(targetId);
      }
      if ((err.code === 'ERR_FORBIDDEN' || err.code === 'ERR_NOT_ADMITTED') && failedOp?.rollback) {
        failedOp.rollback();
      }
    }
    return null;
  }

  applyRemoteMessage(msg: ProtocolMessage): void {
    switch (msg.type) {
      case 'snapshot':
        this.loadSnapshot(msg.payload);
        break;
      case 'stroke_commit':
        this.strokes.set(
          msg.payload.id,
          toBoardStroke({ ...msg.payload, author: msg.from ?? 'trainer' }),
        );
        break;
      case 'stroke_edit':
        if (!msg.payload.strokes) break;
        for (const id of msg.payload.removeIds) {
          const stroke = this.strokes.get(id);
          if (stroke) this.deletedStrokes.set(id, stroke);
          this.strokes.delete(id);
        }
        for (const stroke of msg.payload.strokes) {
          this.deletedStrokes.delete(stroke.id);
          this.strokes.set(stroke.id, toBoardStroke(stroke));
        }
        break;
      case 'object_add':
        this.objects.set(msg.payload.obj.id, cloneObject(msg.payload.obj));
        break;
      case 'object_update': {
        const existing = this.objects.get(msg.payload.id);
        if (!existing) break;
        const merged = { ...existing } as Record<string, unknown>;
        for (const [k, v] of Object.entries(msg.payload.patch)) {
          if (k !== 'id' && k !== 'kind' && k !== 'rev') {
            merged[k] = v;
          }
        }
        merged['rev'] = msg.payload.rev;
        this.objects.set(msg.payload.id, merged as unknown as BoardObject);
        break;
      }
      case 'object_delete': {
        const delIds = 'id' in msg.payload ? [msg.payload.id] : msg.payload.ids;
        for (const id of delIds) {
          const obj = this.objects.get(id);
          if (obj) {
            this.deletedObjects.set(id, cloneObject(obj));
            this.objects.delete(id);
          }
          const st = this.strokes.get(id);
          if (st) {
            this.deletedStrokes.set(id, { ...st, pts: [...st.pts] });
            this.strokes.delete(id);
          }
        }
        break;
      }
      case 'restore': {
        if (msg.payload.objects) {
          for (const obj of msg.payload.objects) {
            this.deletedObjects.delete(obj.id);
            this.objects.set(obj.id, cloneObject(obj));
          }
          break;
        }
        for (const id of msg.payload.ids) {
          const delObj = this.deletedObjects.get(id);
          if (delObj && !this.objects.has(id)) {
            this.deletedObjects.delete(id);
            this.objects.set(id, { ...delObj, rev: delObj.rev + 1 });
          }
          const delSt = this.deletedStrokes.get(id);
          if (delSt && !this.strokes.has(id)) {
            this.deletedStrokes.delete(id);
            this.strokes.set(id, { ...delSt, pts: [...delSt.pts] });
          }
        }
        break;
      }
      case 'clear':
        if (msg.payload.scope === 'strokes' || msg.payload.scope === 'all') {
          for (const [id, st] of this.strokes.entries()) {
            this.deletedStrokes.set(id, { ...st, pts: [...st.pts] });
          }
          this.strokes.clear();
        }
        if (msg.payload.scope === 'objects' || msg.payload.scope === 'all') {
          for (const [id, obj] of this.objects.entries()) {
            this.deletedObjects.set(id, cloneObject(obj));
          }
          this.objects.clear();
        }
        break;
      case 'ack':
        this.applyAck(msg.payload);
        break;
      case 'error':
        this.applyError(msg.payload, msg.id);
        break;
      default:
        break;
    }
  }
}
