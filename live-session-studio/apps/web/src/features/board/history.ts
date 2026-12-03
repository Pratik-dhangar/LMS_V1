import type { BoardObject, Stroke } from '@live-session-studio/protocol';

export const HISTORY_MAX_ENTRIES = 100;

type ObjectAddEntry = { kind: 'object_add'; obj: BoardObject; removedIds?: string[] };
type BucketDeleteEntry = { kind: 'bucket_delete'; id: string; removedIds: string[] };

export type HistoryEntry =
  | { kind: 'stroke_add'; stroke: Stroke }
  | ObjectAddEntry
  | BucketDeleteEntry
  | { kind: 'object_delete'; itemKind: 'object'; obj: BoardObject }
  | { kind: 'object_delete'; itemKind: 'stroke'; stroke: Stroke }
  | {
      kind: 'object_update';
      id: string;
      /** Object rev when this update was pushed; updated as acks arrive. */
      expectedRev: number;
      beforePatch: Record<string, unknown>;
      afterPatch: Record<string, unknown>;
    }
  | { kind: 'eraser'; removedIds: string[]; fragmentIds: string[] }
  | {
      kind: 'clear';
      scope: 'strokes' | 'objects' | 'all';
      strokes: Stroke[];
      objects: BoardObject[];
    };

export class HistoryManager {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private pendingBuckets = new Map<string, ObjectAddEntry | BucketDeleteEntry | null>();

  canUndo(): boolean {
    return this.getUndoCount() > 0;
  }

  canRedo(): boolean {
    return this.getRedoCount() > 0;
  }

  getUndoCount(): number {
    return this.pendingBuckets.size ? 0 : this.undoStack.length;
  }

  getRedoCount(): number {
    return this.pendingBuckets.size ? 0 : this.redoStack.length;
  }

  beginBucketDelete(id: string, entry: ObjectAddEntry | BucketDeleteEntry | null = null): boolean {
    if (this.pendingBuckets.has(id)) return false;
    this.pendingBuckets.set(id, entry);
    return true;
  }

  finishBucketDelete(id: string, removedIds: string[]): void {
    const entry = this.pendingBuckets.get(id);
    if (entry === undefined) return;
    this.pendingBuckets.delete(id);
    if (!removedIds.length) return;
    if (entry) entry.removedIds = removedIds;
    else this.push({ kind: 'bucket_delete', id, removedIds });
  }

  push(entry: HistoryEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > HISTORY_MAX_ENTRIES) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  /** Updates expectedRev on the most recent matching object_update entry when an ack arrives. */
  noteAck(id: string, ackRev: number): void {
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      const e = this.undoStack[i];
      if (e && e.kind === 'object_update' && e.id === id) {
        if (ackRev > e.expectedRev) {
          e.expectedRev = ackRev;
        }
        break;
      }
    }
  }

  popUndo(): HistoryEntry | null {
    if (!this.canUndo()) return null;
    const entry = this.undoStack.pop() ?? null;
    if (entry) {
      this.redoStack.push(entry);
    }
    return entry;
  }

  popRedo(): HistoryEntry | null {
    if (!this.canRedo()) return null;
    const entry = this.redoStack.pop() ?? null;
    if (entry) {
      this.undoStack.push(entry);
    }
    return entry;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.pendingBuckets.clear();
  }
}
