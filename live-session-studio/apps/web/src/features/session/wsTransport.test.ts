import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BUFFERED_AMOUNT_LIMIT_BYTES,
  computeBackoffDelayMs,
  MAX_RECONNECT_MS,
  MIN_RECONNECT_MS,
  STROKE_POINTS_BATCH_MS,
  WsTransport,
  type WebSocketLike,
} from './wsTransport';
import type { TransportStatusEvent } from './transport';

class FakeWebSocket implements WebSocketLike {
  readyState = 0; // CONNECTING
  bufferedAmount = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;
  sent: string[] = [];
  closedWith: Array<{ code?: number; reason?: string }> = [];

  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  receive(data: unknown): void {
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }

  serverClose(code: number, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith.push({ code, reason });
  }
}

function makeTicketFetch() {
  let ticketIdx = 0;
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/ws-ticket')) {
      ticketIdx += 1;
      return new Response(JSON.stringify({ ticket: `tkt_${ticketIdx}`, expiresIn: 30 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });
}

describe('WsTransport', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('fetches a fresh ticket before each connect', async () => {
    const sockets: FakeWebSocket[] = [];
    const urls: string[] = [];
    const fetchMock = makeTicketFetch();

    const transport = new WsTransport({
      roomId: 'room_1',
      role: 'trainer',
      token: 'tok',
      wsBaseUrl: 'ws://127.0.0.1:8000',
      fetchImpl: fetchMock as unknown as typeof fetch,
      webSocketFactory: (url) => {
        urls.push(url);
        const ws = new FakeWebSocket();
        sockets.push(ws);
        return ws;
      },
      random: () => 0.5,
    });

    await transport.connect();
    expect(urls[0]).toContain('/ws/v2/room_1?ticket=tkt_1');
    sockets[0]!.open();

    // Simulate 4408 close -> reconnect fetches tkt_2
    sockets[0]!.serverClose(4408);
    await vi.advanceTimersByTimeAsync(MIN_RECONNECT_MS + 10);
    expect(urls[1]).toContain('/ws/v2/room_1?ticket=tkt_2');
    transport.close();
  });

  it('computes exponential backoff with jitter capped at 15 s', () => {
    expect(computeBackoffDelayMs(0, () => 0)).toBe(Math.round(MIN_RECONNECT_MS * 0.75));
    expect(computeBackoffDelayMs(0, () => 1)).toBe(Math.round(MIN_RECONNECT_MS * 1.25));
    expect(computeBackoffDelayMs(1, () => 0.5)).toBe(1000);
    expect(computeBackoffDelayMs(10, () => 1)).toBe(MAX_RECONNECT_MS);
  });

  it('ignores a stale ticket response after close and connect', async () => {
    const requests: Array<(response: Response) => void> = [];
    const fetchImpl: typeof fetch = () => new Promise((resolve) => requests.push(resolve));
    const webSocketFactory = vi.fn((_url: string) => new FakeWebSocket());
    const transport = new WsTransport({ roomId: 'room_1', role: 'trainer', token: 'tok', fetchImpl, webSocketFactory });

    const stale = transport.connect();
    transport.close('unmount');
    const current = transport.connect();
    requests[1]!(Response.json({ ticket: 'current', expiresIn: 30 }));
    await current;
    requests[0]!(Response.json({ ticket: 'stale', expiresIn: 30 }));
    await stale;

    expect(webSocketFactory).toHaveBeenCalledTimes(1);
    expect(webSocketFactory).toHaveBeenCalledWith(expect.stringContaining('ticket=current'));
    transport.close();
  });

  it('handles close codes 4401, 4403, 4408, 4409, 4410, 4413 according to spec', async () => {
    const runClose = async (code: number, secondCode?: number) => {
      const sockets: FakeWebSocket[] = [];
      const statuses: TransportStatusEvent[] = [];
      const transport = new WsTransport({
        roomId: 'room_c',
        role: 'learner',
        token: 'tok',
        wsBaseUrl: 'ws://127.0.0.1:8000',
        fetchImpl: makeTicketFetch() as unknown as typeof fetch,
        webSocketFactory: () => {
          const ws = new FakeWebSocket();
          sockets.push(ws);
          return ws;
        },
        random: () => 0.5,
      });
      transport.onStatus((ev) => statuses.push(ev));
      await transport.connect();
      sockets[0]!.open();
      sockets[0]!.serverClose(code);
      if (secondCode !== undefined) {
        await vi.advanceTimersByTimeAsync(1000);
        sockets[1]!.serverClose(secondCode);
      }
      transport.close();
      return { sockets, statuses };
    };

    // 4401 retries once, then closes with "session expired"
    const r4401 = await runClose(4401, 4401);
    expect(r4401.sockets.length).toBe(2);
    expect(r4401.statuses.some((s) => s.status === 'closed' && s.reason === 'session expired')).toBe(true);

    // 4403 stops with "this room already has a learner"
    const r4403 = await runClose(4403);
    expect(r4403.statuses.some((s) => s.status === 'closed' && s.reason === 'this room already has a learner')).toBe(true);

    // 4409 stops with "opened in another tab"
    const r4409 = await runClose(4409);
    expect(r4409.statuses.some((s) => s.status === 'closed' && s.reason === 'opened in another tab')).toBe(true);

    // 4410 stops with "session ended"
    const r4410 = await runClose(4410);
    expect(r4410.statuses.some((s) => s.status === 'closed' && s.reason === 'session ended')).toBe(true);

    // 4408 & 4413 reconnect
    const r4408 = await runClose(4408);
    expect(r4408.statuses.some((s) => s.status === 'reconnecting')).toBe(true);
    const r4413 = await runClose(4413);
    expect(r4413.statuses.some((s) => s.status === 'reconnecting')).toBe(true);
  });

  it('drops invalid messages, answers ping with pong, batches stroke_points, and enforces bufferedAmount back-pressure', async () => {
    const sockets: FakeWebSocket[] = [];
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const received: unknown[] = [];

    const transport = new WsTransport({
      roomId: 'room_bp',
      role: 'trainer',
      token: 'tok',
      wsBaseUrl: 'ws://127.0.0.1:8000',
      fetchImpl: makeTicketFetch() as unknown as typeof fetch,
      webSocketFactory: () => {
        const ws = new FakeWebSocket();
        sockets.push(ws);
        return ws;
      },
    });
    transport.onMessage((m) => received.push(m));
    await transport.connect();
    const ws = sockets[0]!;
    ws.open();

    // Invalid message dropped
    ws.receive({ v: 99, type: 'invalid', ts: 1, payload: {} });
    expect(warnSpy).toHaveBeenCalled();
    expect(received.length).toBe(0);

    // Server ping answered with pong
    ws.receive({ v: 1, type: 'ephemeral', ts: 100, payload: { topic: 'ping', data: {} } });
    expect(ws.sent.length).toBe(1);
    expect(JSON.parse(ws.sent[0]!).payload.topic).toBe('pong');

    // Consecutive point samples are batched together.
    transport.send({ v: 1, type: 'stroke_points', ts: 10, payload: { id: 's1', pts: [0, 0] } });
    transport.send({ v: 1, type: 'stroke_points', ts: 11, payload: { id: 's1', pts: [10, 10] } });
    expect(ws.sent.length).toBe(1);
    await vi.advanceTimersByTimeAsync(STROKE_POINTS_BATCH_MS + 5);
    expect(ws.sent.length).toBe(2);
    expect(JSON.parse(ws.sent[1]!).payload.pts).toEqual([0, 0, 10, 10]);

    // Back-pressure: > 1 MB drops live-only messages, keeps reliable ones
    ws.bufferedAmount = BUFFERED_AMOUNT_LIMIT_BYTES + 1;
    transport.send({ v: 1, type: 'view_update', ts: 12, payload: { cx: 0, cy: 0, w: 100, h: 100 } });
    expect(ws.sent.length).toBe(2);
    transport.send({ v: 1, type: 'object_delete', id: 'del1', ts: 13, payload: { id: 'o1' } });
    expect(ws.sent.length).toBe(3);

    ws.bufferedAmount = 0;
    transport.send({ v: 1, type: 'stroke_points', ts: 14, payload: { id: 's2', pts: [20, 20] } });
    transport.send({ v: 1, type: 'stroke_commit', ts: 15, payload: { id: 's2', pts: [0, 0, 20, 20], color: 'ink', width: 2 } });
    expect(ws.sent.slice(3).map((msg) => JSON.parse(msg).type)).toEqual(['stroke_points', 'stroke_commit']);
    await vi.advanceTimersByTimeAsync(STROKE_POINTS_BATCH_MS + 5);
    expect(ws.sent.length).toBe(5);

    transport.close();
  });

  it('resends unacknowledged ops after snapshot on reconnect', async () => {
    const sockets: FakeWebSocket[] = [];
    const transport = new WsTransport({
      roomId: 'room_u',
      role: 'trainer',
      token: 'tok',
      wsBaseUrl: 'ws://127.0.0.1:8000',
      fetchImpl: makeTicketFetch() as unknown as typeof fetch,
      webSocketFactory: () => {
        const ws = new FakeWebSocket();
        sockets.push(ws);
        return ws;
      },
      random: () => 0.5,
    });

    await transport.connect();
    sockets[0]!.open();

    // Send two ops; ack only op1
    transport.send({ v: 1, type: 'object_delete', id: 'op1', ts: 10, payload: { id: 'a' } });
    transport.send({ v: 1, type: 'object_delete', id: 'op2', ts: 11, payload: { id: 'b' } });
    sockets[0]!.receive({ v: 1, type: 'ack', id: 'op1', ts: 12, payload: { id: 'a', rev: 1 } });
    expect(transport.getUnackedCount()).toBe(1);

    // Disconnect and reconnect
    sockets[0]!.serverClose(4408);
    await vi.advanceTimersByTimeAsync(MIN_RECONNECT_MS + 10);
    sockets[1]!.open();
    sockets[1]!.receive({
      v: 1,
      type: 'snapshot',
      ts: 20,
      payload: {
        objects: [],
        strokes: [],
        view: { cx: 0, cy: 0, w: 1440, h: 900, vc: 0 },
        toolAccess: { select: true, drag: true, draw: true, view: false },
        rev: 1,
        ephemeral: {},
      },
    });

    // Only op2 was resent
    expect(sockets[1]!.sent.length).toBe(1);
    expect(JSON.parse(sockets[1]!.sent[0]!).id).toBe('op2');
    transport.close();
  });
});
