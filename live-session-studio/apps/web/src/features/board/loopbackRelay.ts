import type {
  OutboundMessage,
  Transport,
  TransportStatusEvent,
} from '../session/transport';
import {
  validateMessage,
  type AckPayload,
  type BoardObject,
  type ClearPayload,
  type EphemeralPayload,
  type ErrorCode,
  type ErrorPayload,
  type ObjectAddPayload,
  type ObjectDeletePayload,
  type ObjectUpdatePayload,
  type ProtocolMessage,
  type RestorePayload,
  type Role,
  type SnapshotPayload,
  type Stroke,
  type StrokeBeginPayload,
  type StrokeCommitPayload,
  type StrokeEditPayload,
  type StrokePointsPayload,
  type ToolAccess,
  type ToolAccessPayload,
  type ViewRect,
  type ViewUpdatePayload,
} from '@live-session-studio/protocol';

export type TransportMode = 'loopback' | 'server';

export function getTransportMode(): TransportMode {
  const envVal =
    typeof process !== 'undefined' && process.env ? process.env['TRANSPORT'] : undefined;
  return envVal === 'server' ? 'server' : 'loopback';
}

export type RelayableMessageType =
  | 'stroke_begin'
  | 'stroke_points'
  | 'stroke_commit'
  | 'stroke_edit'
  | 'object_add'
  | 'object_update'
  | 'object_delete'
  | 'restore'
  | 'clear'
  | 'view_update'
  | 'tool_access'
  | 'ephemeral';

export type RelayPayloadMap = {
  stroke_begin: StrokeBeginPayload;
  stroke_points: StrokePointsPayload;
  stroke_commit: StrokeCommitPayload;
  stroke_edit: StrokeEditPayload;
  object_add: ObjectAddPayload;
  object_update: ObjectUpdatePayload;
  object_delete: ObjectDeletePayload;
  restore: RestorePayload;
  clear: ClearPayload;
  view_update: ViewUpdatePayload;
  tool_access: ToolAccessPayload;
  ephemeral: EphemeralPayload;
};

export type MessageHandler = (msg: ProtocolMessage) => void;

const LEARNER_ALLOWED_PATCH_KEYS = new Set(['x', 'y', 'bucketId']);
const DRAG_POSITION_PATCH_KEYS = new Set(['x', 'y', 'w', 'h', 'bucketId']);
const SNAPSHOT_EPHEMERAL_TOPICS = new Set([
  'freeze',
  'wait',
  'stopwatch',
  'calculator',
  'music',
  'qa_open',
]);

export interface AuthorityErrorEntry {
  from: Role;
  code: ErrorCode;
  message: string;
  ts: number;
}

export interface AuthorityDispatchResult {
  toPeer: ProtocolMessage | null;
  toSender: ProtocolMessage | null;
}

/**
 * In-memory test authority mirroring docs/protocol.md & app/v2/state.py:
 * permission table, rev increments and acks, same-sender position rule,
 * restore semantics, `clear`, and snapshot generation.
 */
export class FakeAuthority {
  private rev = 0;
  private objects = new Map<string, BoardObject>();
  private strokes = new Map<string, Stroke>();
  private deletedObjects = new Map<string, BoardObject>();
  private deletedStrokes = new Map<string, Stroke>();
  private objectLastWriter = new Map<string, Role>();
  private view: ViewRect = { cx: 0, cy: 0, w: 1440, h: 900, vc: 0 };
  private toolAccess: ToolAccess = { select: false, drag: false, draw: false, view: false };
  private ephemeralState: Record<string, Record<string, unknown>> = {};
  readonly errorLog: AuthorityErrorEntry[] = [];

  getRev(): number {
    return this.rev;
  }

  getToolAccess(): ToolAccess {
    return { ...this.toolAccess };
  }

  getSnapshot(): SnapshotPayload {
    const objects = Array.from(this.objects.values())
      .sort((a, b) => a.z - b.z)
      .map((o) => ({ ...o }));
    const strokes = Array.from(this.strokes.values()).map((s) => ({
      ...s,
      pts: [...s.pts],
    }));
    const ephemeral: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(this.ephemeralState)) {
      ephemeral[k] = { ...v };
    }
    return {
      objects,
      strokes,
      view: { ...this.view },
      toolAccess: { ...this.toolAccess },
      rev: this.rev,
      ephemeral,
    };
  }

  private makeError(
    from: Role,
    code: ErrorCode,
    message: string,
    ts: number,
    id?: string,
    data?: Record<string, unknown>,
  ): ProtocolMessage {
    this.errorLog.push({ from, code, message, ts });
    const payload: ErrorPayload = data ? { code, message, data } : { code, message };
    return validateMessage({
      v: 1,
      type: 'error',
      ...(id ? { id } : {}),
      ts,
      from: 'trainer',
      payload,
    });
  }

  private makeAck(id: string, rev: number, ts: number, msgId?: string): ProtocolMessage {
    const payload: AckPayload = { id, rev };
    return validateMessage({
      v: 1,
      type: 'ack',
      ...(msgId ? { id: msgId } : {}),
      ts,
      from: 'trainer',
      payload,
    });
  }

  process<K extends RelayableMessageType>(
    from: Role,
    type: K,
    payload: RelayPayloadMap[K],
    ts: number,
    msgId?: string,
  ): AuthorityDispatchResult {
    const validated = validateMessage({
      v: 1,
      type,
      ...(msgId ? { id: msgId } : {}),
      ts,
      from,
      payload,
    });

    if (type === 'stroke_begin' || type === 'stroke_points') {
      if (from === 'learner' && !this.toolAccess.draw) {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Drawing permission disabled', ts, msgId),
        };
      }
      return { toPeer: validated, toSender: null };
    }

    if (type === 'stroke_commit') {
      if (from === 'learner' && !this.toolAccess.draw) {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Drawing permission disabled', ts, msgId),
        };
      }
      const p = payload as StrokeCommitPayload;
      const existing = this.strokes.get(p.id);
      if (existing) {
        // Idempotent ack for active stroke
        return { toPeer: null, toSender: this.makeAck(p.id, this.rev, ts, msgId) };
      }
      this.rev += 1;
      const saved: Stroke = {
        id: p.id,
        pts: [...p.pts],
        color: p.color,
        width: p.width,
        author: from,
        tool: p.tool ?? 'pen',
      };
      this.deletedStrokes.delete(p.id);
      this.strokes.set(p.id, saved);
      return {
        toPeer: validateMessage({
          v: 1,
          type: 'stroke_commit',
          ...(msgId ? { id: msgId } : {}),
          ts,
          from,
          payload: saved,
        }),
        toSender: this.makeAck(p.id, this.rev, ts, msgId),
      };
    }

    if (validated.type === 'stroke_edit') {
      if (from !== 'trainer') {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Only trainer can erase ink', ts, msgId),
        };
      }
      const { removeIds, restoreIds = [], fragments = [] } = validated.payload;
      const sourceIds = new Set(removeIds);
      const ids = [...removeIds, ...restoreIds, ...fragments.map(({ id }) => id)];
      if (new Set(ids).size !== ids.length || removeIds.some((id) => !this.strokes.has(id))
        || restoreIds.some((id) => !this.deletedStrokes.has(id))
        || fragments.some(({ id, sourceId }) => !sourceIds.has(sourceId) || this.strokes.has(id) || this.deletedStrokes.has(id))) {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_STALE_REVISION', 'Stroke edit is out of date', ts, msgId),
        };
      }
      const strokes = fragments.map(({ sourceId, id, pts }) => ({ ...this.strokes.get(sourceId)!, id, pts }));
      for (const id of removeIds) {
        this.deletedStrokes.set(id, this.strokes.get(id)!);
        this.strokes.delete(id);
      }
      for (const id of restoreIds) {
        strokes.push(this.deletedStrokes.get(id)!);
        this.deletedStrokes.delete(id);
      }
      for (const stroke of strokes) this.strokes.set(stroke.id, stroke);
      this.rev += 1;
      const result = { ...validated, payload: { removeIds, strokes } };
      return { toPeer: result, toSender: result };
    }

    if (type === 'object_add') {
      if (from !== 'trainer') {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Only trainer can add objects', ts, msgId),
        };
      }
      const p = payload as ObjectAddPayload;
      const existing = this.objects.get(p.obj.id);
      if (existing) {
        return { toPeer: null, toSender: this.makeAck(p.obj.id, this.rev, ts, msgId) };
      }
      this.rev += 1;
      const copy: BoardObject = { ...p.obj, rev: p.obj.rev ?? 1 };
      this.deletedObjects.delete(copy.id);
      this.objects.set(copy.id, copy);
      this.objectLastWriter.set(copy.id, from);
      return {
        toPeer: validated,
        toSender: this.makeAck(copy.id, this.rev, ts, msgId),
      };
    }

    if (type === 'object_update') {
      const p = payload as ObjectUpdatePayload;
      const existing = this.objects.get(p.id);
      if (!existing) {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_INVALID_MESSAGE', 'Object not found', ts, msgId),
        };
      }
      const patchKeys = Object.keys(p.patch);
      if (from === 'learner') {
        if (!this.toolAccess.drag) {
          return {
            toPeer: null,
            toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Dragging objects is disabled', ts, msgId),
          };
        }
        const disallowed = patchKeys.filter((k) => !LEARNER_ALLOWED_PATCH_KEYS.has(k));
        if (disallowed.length > 0) {
          return {
            toPeer: null,
            toSender: this.makeError(
              from,
              'ERR_FORBIDDEN',
              `Learner cannot patch keys: ${disallowed.join(', ')}`,
              ts,
              msgId,
            ),
          };
        }
      }

      const isSameSenderPos =
        this.objectLastWriter.get(p.id) === from &&
        patchKeys.length > 0 &&
        patchKeys.every((k) => DRAG_POSITION_PATCH_KEYS.has(k));

      if (existing.rev !== p.rev && !isSameSenderPos) {
        return {
          toPeer: null,
          toSender: this.makeError(
            from,
            'ERR_STALE_REVISION',
            `Stale revision (expected ${existing.rev}, got ${p.rev})`,
            ts,
            msgId,
            { obj: { ...existing } },
          ),
        };
      }

      this.rev += 1;
      const nextObjRev = existing.rev + 1;
      const updated = { ...existing } as Record<string, unknown>;
      for (const [k, v] of Object.entries(p.patch)) {
        if (k !== 'id' && k !== 'kind' && k !== 'rev') {
          updated[k] = v;
        }
      }
      updated['rev'] = nextObjRev;
      const savedObj = updated as unknown as BoardObject;
      this.objects.set(p.id, savedObj);
      this.objectLastWriter.set(p.id, from);

      return {
        toPeer: validateMessage({
          v: 1,
          type: 'object_update',
          ...(msgId ? { id: msgId } : {}),
          ts,
          from,
          payload: { id: p.id, rev: nextObjRev, patch: p.patch },
        }),
        toSender: this.makeAck(p.id, nextObjRev, ts, msgId),
      };
    }

    if (type === 'object_delete') {
      if (from !== 'trainer') {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Only trainer can delete objects', ts, msgId),
        };
      }
      const p = payload as ObjectDeletePayload;
      const delIds = 'id' in p ? [p.id] : p.ids;
      const bucket = 'id' in p ? this.objects.get(p.id) : undefined;
      if (bucket?.kind === 'bucket') {
        for (const item of this.objects.values()) {
          if (item.kind !== 'bucket' && item.bucketId === bucket.id) delIds.push(item.id);
        }
      }
      this.rev += 1;
      for (const id of delIds) {
        const obj = this.objects.get(id);
        if (obj) {
          this.deletedObjects.set(id, { ...obj });
          this.objects.delete(id);
          this.objectLastWriter.delete(id);
        }
        const st = this.strokes.get(id);
        if (st) {
          this.deletedStrokes.set(id, { ...st, pts: [...st.pts] });
          this.strokes.delete(id);
        }
      }
      if (bucket?.kind === 'bucket') {
        const result = validateMessage({ ...validated, payload: { ids: delIds } });
        return { toPeer: result, toSender: result };
      }
      const ackId = 'id' in p ? p.id : `delete:${delIds.length}`;
      return {
        toPeer: validated,
        toSender: this.makeAck(ackId, this.rev, ts, msgId),
      };
    }

    if (type === 'restore') {
      if (from !== 'trainer') {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Only trainer can restore items', ts, msgId),
        };
      }
      const p = payload as RestorePayload;
      this.rev += 1;
      const restoredObjects: BoardObject[] = [];
      for (const id of p.ids) {
        const delObj = this.deletedObjects.get(id);
        if (delObj && !this.objects.has(id)) {
          this.deletedObjects.delete(id);
          const restoredObj = { ...delObj, rev: delObj.rev + 1 };
          this.objects.set(id, restoredObj);
          restoredObjects.push(restoredObj);
        }
        const delSt = this.deletedStrokes.get(id);
        if (delSt && !this.strokes.has(id)) {
          this.deletedStrokes.delete(id);
          this.strokes.set(id, { ...delSt, pts: [...delSt.pts] });
        }
      }
      if (p.includeObjects) {
        const result = validateMessage({ ...validated, payload: { ids: p.ids, objects: restoredObjects } });
        return { toPeer: result, toSender: result };
      }
      return {
        toPeer: validated,
        toSender: this.makeAck(`restore:${p.ids.length}`, this.rev, ts, msgId),
      };
    }

    if (type === 'clear') {
      if (from !== 'trainer') {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Only trainer can clear the board', ts, msgId),
        };
      }
      const p = payload as ClearPayload;
      this.rev += 1;
      if (p.scope === 'objects' || p.scope === 'all') {
        for (const [id, obj] of this.objects.entries()) {
          this.deletedObjects.set(id, { ...obj });
        }
        this.objects.clear();
        this.objectLastWriter.clear();
      }
      if (p.scope === 'strokes' || p.scope === 'all') {
        for (const [id, st] of this.strokes.entries()) {
          this.deletedStrokes.set(id, { ...st, pts: [...st.pts] });
        }
        this.strokes.clear();
      }
      return {
        toPeer: validated,
        toSender: this.makeAck(`clear:${p.scope}`, this.rev, ts, msgId),
      };
    }

    if (type === 'tool_access') {
      if (from !== 'trainer') {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Only trainer can modify tool access', ts, msgId),
        };
      }
      this.toolAccess = { ...(payload as ToolAccessPayload) };
      return {
        toPeer: validated,
        toSender: this.makeAck('tool_access', this.rev, ts, msgId),
      };
    }

    if (type === 'view_update') {
      if (from === 'learner' && (payload as ViewUpdatePayload).force) {
        return { toPeer: null, toSender: this.makeError(from, 'ERR_FORBIDDEN', 'Only trainer can force a view', ts, msgId) };
      }
      if (from === 'learner' && !this.toolAccess.view) {
        return {
          toPeer: null,
          toSender: this.makeError(from, 'ERR_FORBIDDEN', 'View pan/zoom permission disabled', ts, msgId),
        };
      }
      const { force: _force, smooth: _smooth, ...view } = payload as ViewUpdatePayload;
      this.view = view;
      return { toPeer: validated, toSender: null };
    }

    if (type === 'ephemeral') {
      const p = payload as EphemeralPayload;
      if (SNAPSHOT_EPHEMERAL_TOPICS.has(p.topic)) {
        this.ephemeralState[p.topic] = { ...p.data };
      } else if (p.topic === 'qa_close') {
        delete this.ephemeralState['qa_open'];
      }
      return { toPeer: validated, toSender: null };
    }

    return { toPeer: validated, toSender: null };
  }
}

export interface LoopbackRelayOptions {
  authority?: FakeAuthority;
}

export class LoopbackRelay {
  private latencyMs: number;
  readonly authority: FakeAuthority | null;
  private handlers: Record<Role, Set<MessageHandler>> = {
    trainer: new Set(),
    learner: new Set(),
  };
  private timers: Set<ReturnType<typeof setTimeout>> = new Set();

  constructor(initialLatencyMs = 0, options?: LoopbackRelayOptions) {
    this.latencyMs = Math.max(0, initialLatencyMs);
    this.authority = options?.authority ?? null;
  }

  setLatencyMs(ms: number): void {
    this.latencyMs = Math.max(0, ms);
  }

  getLatencyMs(): number {
    return this.latencyMs;
  }

  subscribe(role: Role, handler: MessageHandler): () => void {
    this.handlers[role].add(handler);
    return () => {
      this.handlers[role].delete(handler);
    };
  }

  private deliverTo(role: Role, msg: ProtocolMessage): void {
    const dispatch = (): void => {
      const listeners = this.handlers[role];
      for (const fn of listeners) {
        fn(msg);
      }
    };

    if (this.latencyMs <= 0) {
      dispatch();
    } else {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        dispatch();
      }, this.latencyMs);
      this.timers.add(timer);
    }
  }

  send<K extends RelayableMessageType>(
    from: Role,
    type: K,
    payload: RelayPayloadMap[K],
    ts?: number,
    msgId?: string,
  ): ProtocolMessage {
    const stamp = ts ?? Date.now();
    const targetRole: Role = from === 'trainer' ? 'learner' : 'trainer';

    if (this.authority) {
      const { toPeer, toSender } = this.authority.process(from, type, payload, stamp, msgId);
      if (toPeer) {
        this.deliverTo(targetRole, toPeer);
      }
      if (toSender) {
        this.deliverTo(from, toSender);
      }
      return toPeer ?? toSender ?? validateMessage({ v: 1, type, ts: stamp, from, payload });
    }

    const validated = validateMessage({
      v: 1 as const,
      type,
      ...(msgId ? { id: msgId } : {}),
      ts: stamp,
      from,
      payload,
    });
    this.deliverTo(targetRole, validated);
    return validated;
  }

  dispose(): void {
    for (const t of this.timers) {
      clearTimeout(t);
    }
    this.timers.clear();
    this.handlers.trainer.clear();
    this.handlers.learner.clear();
  }
}

/** Transport adapter around LoopbackRelay for a specific role. */
export class LoopbackTransport implements Transport {
  private readonly relay: LoopbackRelay;
  private readonly role: Role;
  private statusListeners = new Set<(ev: TransportStatusEvent) => void>();
  private unsubRelay: (() => void) | null = null;
  private msgListeners = new Set<(msg: ProtocolMessage) => void>();

  constructor(relay: LoopbackRelay, role: Role) {
    this.relay = relay;
    this.role = role;
  }

  connect(): void {
    if (!this.unsubRelay) {
      this.unsubRelay = this.relay.subscribe(this.role, (msg) => {
        for (const cb of this.msgListeners) cb(msg);
      });
    }
    for (const cb of this.statusListeners) cb({ status: 'open', retryCount: 0 });
  }

  close(reason = 'closed'): void {
    this.unsubRelay?.();
    this.unsubRelay = null;
    for (const cb of this.statusListeners) cb({ status: 'closed', reason, retryCount: 0 });
  }

  send(msg: ProtocolMessage | OutboundMessage): void {
    const type = msg.type as RelayableMessageType;
    this.relay.send(
      this.role,
      type,
      msg.payload as RelayPayloadMap[typeof type],
      msg.ts,
      msg.id,
    );
  }

  onMessage(cb: (msg: ProtocolMessage) => void): () => void {
    this.msgListeners.add(cb);
    return () => this.msgListeners.delete(cb);
  }

  onStatus(cb: (ev: TransportStatusEvent) => void): () => void {
    this.statusListeners.add(cb);
    cb({ status: this.unsubRelay ? 'open' : 'idle', retryCount: 0 });
    return () => this.statusListeners.delete(cb);
  }
}
