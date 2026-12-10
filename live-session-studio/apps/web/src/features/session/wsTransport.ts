import { validateMessage, type ProtocolMessage, type Role } from '@live-session-studio/protocol';
import { ApiError, getWsBaseUrl, issueWsTicket, rejoinRoom, saveRoomAuth } from './api';
import type { OutboundMessage, Transport, TransportStatus, TransportStatusEvent } from './transport';

export const BUFFERED_AMOUNT_LIMIT_BYTES = 1_000_000;
export const STROKE_POINTS_BATCH_MS = 25;
export const MIN_RECONNECT_MS = 500;
export const MAX_RECONNECT_MS = 15_000;
export const REJOIN_REFRESH_THRESHOLD_SEC = 600; // 10 minutes

const LIVE_ONLY_TYPES = new Set(['stroke_begin', 'stroke_points', 'view_update', 'ephemeral']);
const httpTerminalReasons: Partial<Record<number, string>> = {
  401: 'session expired', 403: 'learner removed', 404: 'room not found', 410: 'session ended',
};
const ACKABLE_TYPES = new Set([
  'stroke_commit',
  'stroke_edit',
  'object_add',
  'object_update',
  'object_delete',
  'restore',
  'clear',
  'tool_access',
]);

export interface WebSocketLike {
  readonly readyState: number;
  readonly bufferedAmount: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface WsTransportOptions {
  roomId: string;
  role: Role;
  token: string;
  wsBaseUrl?: string;
  fetchImpl?: typeof fetch;
  webSocketFactory?: WebSocketFactory;
  now?: () => number;
  random?: () => number;
  onTokenRefreshed?: (nextToken: string) => void;
}

export function decodeJwtExp(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const b64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
    const jsonStr =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf-8');
    const payload = JSON.parse(jsonStr) as { exp?: unknown };
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

export function computeBackoffDelayMs(attempt: number, random = Math.random): number {
  const base = Math.min(MAX_RECONNECT_MS, MIN_RECONNECT_MS * 2 ** Math.max(0, attempt));
  const jitterFactor = 0.75 + 0.5 * random();
  return Math.min(MAX_RECONNECT_MS, Math.round(base * jitterFactor));
}

export class WsTransport implements Transport {
  private readonly roomId: string;
  private readonly role: Role;
  private token: string;
  private readonly wsBaseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly wsFactory: WebSocketFactory;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly onTokenRefreshed?: (nextToken: string) => void;

  private ws: WebSocketLike | null = null;
  private status: TransportStatus = 'idle';
  private retryCount = 0;
  private manuallyClosed = false;
  private connectionAttempt = 0;
  private retried4401 = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private msgSeq = 0;

  private messageListeners = new Set<(msg: ProtocolMessage) => void>();
  private statusListeners = new Set<(ev: TransportStatusEvent) => void>();

  private unackedOps = new Map<string, OutboundMessage>();
  private pendingStrokePoints = new Map<string, number[]>();
  private strokeBatchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: WsTransportOptions) {
    this.roomId = options.roomId;
    this.role = options.role;
    this.token = options.token;
    this.wsBaseUrl = (options.wsBaseUrl ?? getWsBaseUrl()).replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.wsFactory =
      options.webSocketFactory ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
    this.onTokenRefreshed = options.onTokenRefreshed;
  }

  getStatus(): TransportStatus {
    return this.status;
  }

  getRoomToken(): string {
    return this.token;
  }

  getUnackedCount(): number {
    return this.unackedOps.size;
  }

  onMessage(cb: (msg: ProtocolMessage) => void): () => void {
    this.messageListeners.add(cb);
    return () => this.messageListeners.delete(cb);
  }

  onStatus(cb: (event: TransportStatusEvent) => void): () => void {
    this.statusListeners.add(cb);
    cb({ status: this.status, retryCount: this.retryCount });
    return () => this.statusListeners.delete(cb);
  }

  private emitStatus(status: TransportStatus, reason?: string): void {
    this.status = status;
    const ev: TransportStatusEvent = {
      status,
      ...(reason !== undefined ? { reason } : {}),
      retryCount: this.retryCount,
    };
    for (const cb of this.statusListeners) {
      cb(ev);
    }
  }

  async connect(): Promise<void> {
    this.manuallyClosed = false;
    return this.connectInternal();
  }

  private async connectInternal(): Promise<void> {
    if (this.manuallyClosed || this.ws) return;
    const attempt = ++this.connectionAttempt;
    const isCurrent = () => !this.manuallyClosed && this.connectionAttempt === attempt;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.emitStatus(this.retryCount > 0 ? 'reconnecting' : 'connecting');

    try {
      // Refresh learner token if it expires in under 10 minutes
      if (this.role === 'learner') {
        const exp = decodeJwtExp(this.token);
        const nowSec = this.now() / 1000;
        if (exp !== null && exp - nowSec < REJOIN_REFRESH_THRESHOLD_SEC) {
          const rejoined = await rejoinRoom(this.roomId, this.token, this.fetchImpl);
          if (!isCurrent()) return;
          this.token = rejoined.learnerToken;
          saveRoomAuth(this.roomId, { token: this.token, role: 'learner' });
          this.onTokenRefreshed?.(this.token);
        }
      }

      const { ticket } = await issueWsTicket(this.roomId, this.token, this.fetchImpl);
      if (!isCurrent()) return;

      const url = `${this.wsBaseUrl}/ws/v2/${encodeURIComponent(this.roomId)}?ticket=${encodeURIComponent(ticket)}`;
      const ws = this.wsFactory(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws || this.manuallyClosed) return;
        this.retryCount = 0;
        this.emitStatus('open');
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws || this.manuallyClosed) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(ev.data);
        } catch (err) {
          console.warn('[wsTransport] Dropping non-JSON message:', err);
          return;
        }

        let validated: ProtocolMessage;
        try {
          validated = validateMessage(parsed);
        } catch (err) {
          console.warn('[wsTransport] Dropping invalid protocol message:', err);
          return;
        }

        // Answer server heartbeat ping silently
        if (validated.type === 'ephemeral' && validated.payload.topic === 'ping') {
          this.sendRaw({
            v: 1,
            type: 'ephemeral',
            ts: this.now(),
            payload: { topic: 'pong', data: {} },
          });
          return;
        }

        if (validated.type === 'snapshot') {
          this.retried4401 = false;
        }

        if (validated.type === 'ack') {
          this.unackedOps.delete(validated.payload.id);
          if (validated.id) {
            this.unackedOps.delete(validated.id);
          }
        } else if (validated.type === 'error' && validated.id) {
          this.unackedOps.delete(validated.id);
        }

        for (const cb of this.messageListeners) {
          cb(validated);
        }

        // After snapshot replaces replica, resend any remaining unacknowledged ops
        if (validated.type === 'snapshot' && this.unackedOps.size > 0) {
          for (const op of this.unackedOps.values()) {
            this.sendRaw(op);
          }
        }
      };

      ws.onerror = () => {
        // Handled by onclose
      };

      ws.onclose = (ev) => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.resetStrokePoints();
        if (this.manuallyClosed) {
          this.emitStatus('closed', 'closed');
          return;
        }

        const code = ev.code;
        if ((code === 4401 || code === 4403) && /(?:rejected by trainer|learner was rejected)/i.test(ev.reason ?? '')) {
          this.manuallyClosed = true;
          this.emitStatus('closed', 'learner removed');
          return;
        }
        if (code === 4401) {
          if (!this.retried4401) {
            this.retried4401 = true;
            this.scheduleReconnect();
          } else {
            this.manuallyClosed = true;
            this.emitStatus('closed', 'session expired');
          }
          return;
        }
        if (code === 4403) {
          this.manuallyClosed = true;
          this.emitStatus('closed', 'this room already has a learner');
          return;
        }
        if (code === 4409) {
          this.manuallyClosed = true;
          this.emitStatus('closed', 'opened in another tab');
          return;
        }
        if (code === 4410) {
          this.manuallyClosed = true;
          this.emitStatus('closed', 'session ended');
          return;
        }

        // 4408, 4413, network errors -> reconnect
        this.scheduleReconnect();
      };
    } catch (err) {
      if (!isCurrent()) return;
      if (err instanceof ApiError) {
        const reason = httpTerminalReasons[err.status];
        if (reason) {
          this.manuallyClosed = true;
          this.emitStatus('closed', reason);
          return;
        }
      }
      const msg = err instanceof Error ? err.message : 'Connection failed';
      this.scheduleReconnect(msg);
    }
  }

  private scheduleReconnect(reason?: string): void {
    if (this.manuallyClosed) return;
    const delay = computeBackoffDelayMs(this.retryCount, this.random);
    this.retryCount += 1;
    this.emitStatus('reconnecting', reason);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectInternal();
    }, delay);
  }

  private flushStrokePoints(): void {
    if (this.strokeBatchTimer !== null) {
      clearTimeout(this.strokeBatchTimer);
      this.strokeBatchTimer = null;
    }
    if (this.pendingStrokePoints.size === 0) return;

    for (const [id, pts] of this.pendingStrokePoints.entries()) {
      if (pts.length < 2) continue;
      this.sendRaw({
        v: 1,
        type: 'stroke_points',
        ts: this.now(),
        payload: { id, pts },
      });
    }
    this.pendingStrokePoints.clear();
  }

  private resetStrokePoints(): void {
    if (this.strokeBatchTimer !== null) clearTimeout(this.strokeBatchTimer);
    this.strokeBatchTimer = null;
    this.pendingStrokePoints.clear();
  }

  private sendRaw(msg: OutboundMessage | ProtocolMessage): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return;

    const isPong =
      msg.type === 'ephemeral' &&
      (msg.payload as { topic?: unknown }).topic === 'pong';

    if (
      LIVE_ONLY_TYPES.has(msg.type) &&
      !isPong &&
      ws.bufferedAmount > BUFFERED_AMOUNT_LIMIT_BYTES
    ) {
      // Back-pressure: drop live-only messages when send buffer > 1 MB
      return;
    }

    ws.send(JSON.stringify(msg));
  }

  send(msg: ProtocolMessage | OutboundMessage): void {
    const outbound: OutboundMessage = {
      ...(msg as OutboundMessage),
      v: 1,
      ts: msg.ts || this.now(),
    };

    if (ACKABLE_TYPES.has(outbound.type)) {
      if (!outbound.id) {
        this.msgSeq += 1;
        outbound.id = `op_${this.now()}_${this.msgSeq}`;
      }
      this.unackedOps.set(outbound.id, outbound);
    }

    if (outbound.type === 'stroke_points') {
      const p = outbound.payload as { id: string; pts: number[] };
      const existing = this.pendingStrokePoints.get(p.id);
      if (existing) {
        existing.push(...p.pts);
      } else {
        this.pendingStrokePoints.set(p.id, [...p.pts]);
      }
      if (this.strokeBatchTimer === null) {
        this.strokeBatchTimer = setTimeout(() => {
          this.strokeBatchTimer = null;
          this.flushStrokePoints();
        }, STROKE_POINTS_BATCH_MS);
      }
      return;
    }

    if (outbound.type === 'stroke_commit') this.flushStrokePoints();
    this.sendRaw(outbound);
  }

  close(reason = 'closed'): void {
    this.manuallyClosed = true;
    this.connectionAttempt += 1;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.resetStrokePoints();
    if (this.ws) {
      try {
        this.ws.close(1000, reason);
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.emitStatus('closed', reason);
  }
}
