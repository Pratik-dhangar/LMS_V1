import React from 'react';
import type { StoreApi } from 'zustand/vanilla';
import {
  Eraser,
  Eye,
  Hand,
  ImagePlus,
  MousePointer2,
  PackagePlus,
  PenLine,
  Redo2,
  Type,
  Undo2,
} from 'lucide-react';
import type {
  BucketObj,
  ImageObj,
  ProtocolMessage,
  Role,
  TextObj,
  ToolAccess,
} from '@live-session-studio/protocol';
import { useSessionStore } from '../../store/sessionStore';
import {
  performRedo,
  performUndo,
  sendObjectAdd,
  sendObjectUpdate,
} from '../board/boardActions';
import { createBoardStore, type BoardState, type BoardTool } from '../board/boardStore';
import { BoardViewport } from '../board/BoardViewport';
import {
  BUCKET_COLORS,
  BUCKET_DEFAULT_HEIGHT,
  BUCKET_DEFAULT_WIDTH,
  findFirstFreeBucketSpot,
} from '../board/bucketLayout';
import { toView } from '../board/camera';
import type { RelayPayloadMap, RelayableMessageType } from '../board/loopbackRelay';
import { ViewSyncController, type SendRelayFn } from '../board/viewSync';
import {
  admitLearner,
  createRoom,
  endRoom,
  joinRoom,
  loadRoomAuth,
  rejectLearner,
  rejoinRoom,
  saveRoomAuth,
} from './api';
import type { TransportStatusEvent } from './transport';
import { WsTransport } from './wsTransport';

function navigateTo(path: string): void {
  window.location.assign(path);
}

export const CreateRoomPage: React.FC = () => {
  const [creating, setCreating] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [created, setCreated] = React.useState<{
    roomId: string;
    learnerJoinCode: string;
  } | null>(null);

  const handleCreate = async (): Promise<void> => {
    setCreating(true);
    setError(null);
    try {
      const res = await createRoom();
      saveRoomAuth(res.roomId, { token: res.trainerToken, role: 'trainer' });
      setCreated({ roomId: res.roomId, learnerJoinCode: res.learnerJoinCode });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create room');
    } finally {
      setCreating(false);
    }
  };

  const joinLink = created
    ? `${window.location.origin}/join?roomId=${encodeURIComponent(created.roomId)}&code=${encodeURIComponent(created.learnerJoinCode)}`
    : '';

  return (
    <div className="min-h-screen w-screen bg-neutral-950 text-neutral-100 flex flex-col">
      <header className="h-14 border-b border-neutral-800 bg-neutral-900/80 px-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-rose-800 flex items-center justify-center font-bold text-white">
            LS
          </div>
          <div>
            <h1 className="text-sm font-semibold">Live Session Studio</h1>
            <p className="text-xs text-neutral-400">Infinite Synced Canvas</p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="px-2 py-1 rounded bg-neutral-800 border border-neutral-700 text-neutral-300">
            Protocol v1
          </span>
          <a href="/join" className="text-sky-400 hover:underline">
            Join a Room
          </a>
          <a href="/harness" className="text-neutral-400 hover:underline">
            Canvas Harness
          </a>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-4 shadow-xl">
          <h2 className="text-lg font-semibold">Create 1-to-1 Session</h2>
          <p className="text-xs text-neutral-400">
            Start a trainer room and share the join code or link with your learner.
          </p>

          {error && (
            <div className="p-2.5 rounded bg-rose-950/70 border border-rose-700 text-rose-200 text-xs">
              {error}
            </div>
          )}

          {!created ? (
            <button
              type="button"
              data-testid="create-room-btn"
              disabled={creating}
              onClick={() => void handleCreate()}
              className="w-full py-2.5 px-4 rounded-lg bg-rose-700 hover:bg-rose-600 disabled:opacity-50 text-sm font-medium text-white"
            >
              {creating ? 'Creating room...' : 'Create Room as Trainer'}
            </button>
          ) : (
            <div className="space-y-3" data-testid="room-created-card">
              <div className="p-3 rounded-lg bg-neutral-950 border border-neutral-800 space-y-1.5 text-xs">
                <div>
                  <span className="text-neutral-400">Room ID: </span>
                  <span className="font-mono text-neutral-100" data-testid="created-room-id">
                    {created.roomId}
                  </span>
                </div>
                <div>
                  <span className="text-neutral-400">Join Code: </span>
                  <span className="font-mono font-bold text-emerald-400" data-testid="created-join-code">
                    {created.learnerJoinCode}
                  </span>
                </div>
                <div className="break-all">
                  <span className="text-neutral-400">Learner Link: </span>
                  <a
                    href={joinLink}
                    data-testid="created-join-link"
                    className="text-sky-400 hover:underline font-mono"
                  >
                    {joinLink}
                  </a>
                </div>
              </div>

              <button
                type="button"
                data-testid="enter-session-btn"
                onClick={() => navigateTo(`/session/${encodeURIComponent(created.roomId)}`)}
                className="w-full py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-sm font-medium text-white"
              >
                Enter Session
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

export const JoinRoomPage: React.FC = () => {
  const params =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const [roomId, setRoomId] = React.useState(params?.get('roomId') ?? '');
  const [joinCode, setJoinCode] = React.useState(params?.get('code') ?? '');
  const [displayName, setDisplayName] = React.useState('Learner');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const cleanRoom = roomId.trim();
      const res = await joinRoom(cleanRoom, joinCode.trim(), displayName.trim() || 'Learner');
      saveRoomAuth(cleanRoom, { token: res.learnerToken, role: 'learner' });
      navigateTo(`/session/${encodeURIComponent(cleanRoom)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to join room');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-6">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-4 shadow-xl"
      >
        <h1 className="text-lg font-semibold">Join Live Session</h1>
        {error && (
          <div
            data-testid="join-error"
            className="p-2.5 rounded bg-rose-950/70 border border-rose-700 text-rose-200 text-xs"
          >
            {error}
          </div>
        )}
        <div className="space-y-1">
          <label className="block text-xs text-neutral-400">Room ID</label>
          <input
            data-testid="join-room-id"
            required
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            className="w-full px-3 py-2 rounded bg-neutral-950 border border-neutral-700 text-sm"
            placeholder="room_..."
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs text-neutral-400">Join Code</label>
          <input
            data-testid="join-code-input"
            required
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
            className="w-full px-3 py-2 rounded bg-neutral-950 border border-neutral-700 text-sm font-mono"
            placeholder="8-character code"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs text-neutral-400">Your Name</label>
          <input
            data-testid="join-name-input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full px-3 py-2 rounded bg-neutral-950 border border-neutral-700 text-sm"
            placeholder="Learner"
          />
        </div>
        <button
          type="submit"
          data-testid="join-submit-btn"
          disabled={submitting}
          className="w-full py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-sm font-medium text-white"
        >
          {submitting ? 'Joining...' : 'Join Room'}
        </button>
      </form>
    </div>
  );
};

export interface SessionRuntime {
  boardStore: StoreApi<BoardState>;
  viewSync: ViewSyncController;
  transport: WsTransport;
  send: SendRelayFn;
}

declare global {
  interface Window {
    __SESSION_RUNTIME__?: SessionRuntime;
  }
}

function useBoardSnapshot<T>(store: StoreApi<BoardState>, selector: (s: BoardState) => T): T {
  const [val, setVal] = React.useState<T>(() => selector(store.getState()));
  React.useEffect(() => {
    setVal(selector(store.getState()));
    return store.subscribe((next) => {
      const nextVal = selector(next);
      setVal((prev) => (Object.is(prev, nextVal) ? prev : nextVal));
    });
  }, [store, selector]);
  return val;
}

const DEMO_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">' +
      '<rect width="120" height="120" rx="16" fill="#1e293b"/>' +
      '<circle cx="60" cy="60" r="32" fill="#38bdf8"/>' +
      '</svg>',
  );

export const SessionPage: React.FC<{ roomId: string }> = ({ roomId }) => {
  const auth = React.useMemo(() => loadRoomAuth(roomId), [roomId]);
  const [ended, setEnded] = React.useState(false);
  const [confirmEnd, setConfirmEnd] = React.useState(false);
  const [admitted, setAdmitted] = React.useState<boolean>(() => auth?.role === 'trainer');
  const [learnerWaitingModal, setLearnerWaitingModal] = React.useState(false);
  const [fatalReason, setFatalReason] = React.useState<string | null>(null);
  const itemSeqRef = React.useRef(0);

  const { connectionStatus, lastError, peerState, setPeerState, setConnectionState, setSessionId, setRole } =
    useSessionStore();

  const runtimeRef = React.useRef<SessionRuntime | null>(null);
  if (runtimeRef.current === null && auth) {
    const boardStore = createBoardStore({
      width: typeof window !== 'undefined' ? window.innerWidth : 1440,
      height: typeof window !== 'undefined' ? Math.max(300, window.innerHeight - 56) : 844,
      role: auth.role,
      withDemoObjects: false,
    });
    const transport = new WsTransport({
      roomId,
      role: auth.role,
      token: auth.token,
    });
    const send: SendRelayFn = <K extends RelayableMessageType>(
      from: Role,
      type: K,
      payload: RelayPayloadMap[K],
      ts?: number,
    ) => {
      transport.send({
        v: 1,
        type,
        ts: ts ?? Date.now(),
        from,
        payload: payload as unknown as Record<string, unknown>,
      });
    };
    const viewSync = new ViewSyncController({
      store: boardStore,
      role: auth.role,
      send,
    });
    runtimeRef.current = { boardStore, viewSync, transport, send };
  }
  const rt = runtimeRef.current;

  React.useEffect(() => {
    if (!auth || !rt) return;
    setSessionId(roomId);
    setRole(auth.role);
    window.__SESSION_RUNTIME__ = rt;

    const unsubStatus = rt.transport.onStatus((ev: TransportStatusEvent) => {
      setConnectionState(ev.status, ev.reason ?? null, ev.retryCount);
      if (ev.status === 'closed' && ev.reason) {
        if (ev.reason === 'session ended') {
          setEnded(true);
        } else if (ev.reason !== 'closed' && ev.reason !== 'unmount') {
          setFatalReason(ev.reason);
        }
      } else if (ev.status === 'open') {
        setFatalReason(null);
      }
    });

    const unsubMsg = rt.transport.onMessage((msg: ProtocolMessage) => {
      if (msg.type === 'peer') {
        setPeerState(msg.payload.state);
        if (auth.role === 'trainer' && msg.payload.role === 'learner') {
          setLearnerWaitingModal(msg.payload.state === 'waiting');
        }
        if (auth.role === 'learner' && msg.payload.role === 'learner') {
          if (msg.payload.state === 'admitted') {
            setAdmitted(true);
          } else if (msg.payload.state === 'waiting') {
            setAdmitted(false);
          }
        }
        return;
      }
      if (msg.type === 'snapshot') {
        if (auth.role === 'learner') {
          setAdmitted(true);
        }
      }
      if (msg.type === 'stroke_begin') {
        rt.boardStore
          .getState()
          .beginLiveStroke(msg.payload.id, msg.payload.color, msg.payload.width, msg.from ?? 'trainer');
        return;
      }
      if (msg.type === 'stroke_points') {
        rt.boardStore.getState().appendLiveStrokePoints(msg.payload.id, msg.payload.pts);
        return;
      }

      rt.viewSync.handleIncoming(msg);
      rt.boardStore.getState().applyRemoteMessage(msg);
    });

    let cancelled = false;
    const boot = async (): Promise<void> => {
      if (auth.role === 'learner') {
        try {
          const rejoined = await rejoinRoom(roomId, auth.token);
          if (cancelled) return;
          saveRoomAuth(roomId, { token: rejoined.learnerToken, role: 'learner' });
          if (rejoined.status === 'ended') {
            setEnded(true);
            return;
          }
          setAdmitted(rejoined.admissionState === 'admitted');
        } catch {
          // Proceed to connect; WS close code will report 4401/4403/4410
        }
      }
      if (!cancelled) {
        void rt.transport.connect();
      }
    };
    void boot();

    return () => {
      cancelled = true;
      unsubStatus();
      unsubMsg();
      rt.viewSync.dispose();
      rt.transport.close('unmount');
      delete window.__SESSION_RUNTIME__;
    };
  }, [auth, rt, roomId, setConnectionState, setPeerState, setRole, setSessionId]);

  if (!auth || !rt) {
    return (
      <div className="min-h-screen w-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-6">
        <div className="max-w-sm rounded-xl border border-neutral-800 bg-neutral-900 p-6 text-center space-y-3">
          <h1 className="text-base font-semibold">No Session Token Found</h1>
          <p className="text-xs text-neutral-400">Create a room as trainer or join with a code.</p>
          <div className="flex justify-center gap-3 text-xs">
            <a href="/" className="px-3 py-1.5 rounded bg-rose-700 text-white">
              Create Room
            </a>
            <a href={`/join?roomId=${encodeURIComponent(roomId)}`} className="px-3 py-1.5 rounded bg-sky-600 text-white">
              Join Room
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (ended) {
    return (
      <div
        data-testid="session-ended-screen"
        className="min-h-screen w-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-6"
      >
        <div className="max-w-sm rounded-xl border border-neutral-800 bg-neutral-900 p-6 text-center space-y-3">
          <h1 className="text-lg font-semibold">Session Ended</h1>
          <p className="text-xs text-neutral-400">This live session has been closed.</p>
          <a href="/" className="inline-block px-4 py-2 rounded bg-neutral-800 text-xs text-white">
            Back to Home
          </a>
        </div>
      </div>
    );
  }

  if (fatalReason) {
    return (
      <div
        data-testid="session-fatal-screen"
        className="min-h-screen w-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-6"
      >
        <div className="max-w-sm rounded-xl border border-rose-800 bg-neutral-900 p-6 text-center space-y-3">
          <h1 className="text-base font-semibold text-rose-400">Connection Closed</h1>
          <p className="text-xs text-neutral-200" data-testid="session-fatal-reason">
            {fatalReason}
          </p>
        </div>
      </div>
    );
  }

  if (auth.role === 'learner' && !admitted) {
    return (
      <div
        data-testid="learner-waiting-screen"
        className="min-h-screen w-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-6"
      >
        <div className="max-w-sm rounded-xl border border-neutral-800 bg-neutral-900 p-6 text-center space-y-2">
          <h1 className="text-base font-semibold">Waiting for Trainer</h1>
          <p className="text-xs text-neutral-400">
            You will enter the board automatically once the trainer admits you.
          </p>
          <p className="text-[11px] text-neutral-500 font-mono">status: {connectionStatus}</p>
        </div>
      </div>
    );
  }

  return (
    <ActiveSessionBoard
      roomId={roomId}
      role={auth.role}
      token={auth.token}
      rt={rt}
      connectionStatus={connectionStatus}
      lastError={lastError}
      peerState={peerState}
      learnerWaitingModal={learnerWaitingModal}
      confirmEnd={confirmEnd}
      setConfirmEnd={setConfirmEnd}
      onAdmit={async () => {
        await admitLearner(roomId, auth.token);
        setLearnerWaitingModal(false);
      }}
      onReject={async () => {
        await rejectLearner(roomId, auth.token);
        setLearnerWaitingModal(false);
      }}
      onEndSession={async () => {
        await endRoom(roomId, auth.token);
        setEnded(true);
      }}
      itemSeqRef={itemSeqRef}
    />
  );
};

interface ActiveSessionBoardProps {
  roomId: string;
  role: Role;
  token: string;
  rt: SessionRuntime;
  connectionStatus: string;
  lastError: string | null;
  peerState: string;
  learnerWaitingModal: boolean;
  confirmEnd: boolean;
  setConfirmEnd: (v: boolean) => void;
  onAdmit: () => Promise<void>;
  onReject: () => Promise<void>;
  onEndSession: () => Promise<void>;
  itemSeqRef: React.MutableRefObject<number>;
}

const ActiveSessionBoard: React.FC<ActiveSessionBoardProps> = ({
  roomId,
  role,
  rt,
  connectionStatus,
  lastError,
  peerState,
  learnerWaitingModal,
  confirmEnd,
  setConfirmEnd,
  onAdmit,
  onReject,
  onEndSession,
  itemSeqRef,
}) => {
  const tool = useBoardSnapshot(rt.boardStore, React.useCallback((s) => s.tool, []));
  const toolAccess = useBoardSnapshot(rt.boardStore, React.useCallback((s) => s.toolAccess, []));
  const undoCount = useBoardSnapshot(rt.boardStore, React.useCallback((s) => s.undoCount, []));
  const redoCount = useBoardSnapshot(rt.boardStore, React.useCallback((s) => s.redoCount, []));
  const selectedIds = useBoardSnapshot(rt.boardStore, React.useCallback((s) => s.selectedIds, []));
  const learnerMovedAway = useBoardSnapshot(rt.boardStore, React.useCallback((s) => s.learnerMovedAway, []));

  const isTrainer = role === 'trainer';

  const toggleAccess = (key: keyof ToolAccess) => {
    const cur = rt.boardStore.getState().toolAccess;
    const next: ToolAccess = { ...cur, [key]: !cur[key] };
    rt.boardStore.getState().setToolAccess(next);
    rt.send('trainer', 'tool_access', next);
  };

  const addBucket = () => {
    const s = rt.boardStore.getState();
    const view = toView(s.camera, Math.max(1, s.viewport.width), Math.max(1, s.viewport.height));
    const existing = s.objects.filter((o): o is BucketObj => o.kind === 'bucket');
    const spot = findFirstFreeBucketSpot(view, existing, BUCKET_DEFAULT_WIDTH, BUCKET_DEFAULT_HEIGHT);
    itemSeqRef.current += 1;
    const maxZ = s.objects.reduce((m, o) => Math.max(m, o.z), 0);
    const bucket: BucketObj = {
      id: crypto.randomUUID(),
      kind: 'bucket',
      x: spot.x,
      y: spot.y,
      w: BUCKET_DEFAULT_WIDTH,
      h: BUCKET_DEFAULT_HEIGHT,
      z: maxZ + 1,
      rev: 1,
      label: `Bucket ${itemSeqRef.current}`,
      color: BUCKET_COLORS[(itemSeqRef.current - 1) % BUCKET_COLORS.length] ?? BUCKET_COLORS[0],
    };
    sendObjectAdd(rt.boardStore, bucket, rt.send, true);
  };

  const addImage = () => {
    const s = rt.boardStore.getState();
    const view = toView(s.camera, Math.max(1, s.viewport.width), Math.max(1, s.viewport.height));
    itemSeqRef.current += 1;
    const maxZ = s.objects.reduce((m, o) => Math.max(m, o.z), 0);
    const img: ImageObj = {
      id: crypto.randomUUID(),
      kind: 'image',
      x: Math.round(view.cx - 100),
      y: Math.round(view.cy - 100),
      w: 96,
      h: 96,
      z: maxZ + 1,
      rev: 1,
      src: DEMO_SVG,
      title: `Item ${itemSeqRef.current}`,
    };
    sendObjectAdd(rt.boardStore, img, rt.send, true);
  };

  const addText = () => {
    const s = rt.boardStore.getState();
    const view = toView(s.camera, Math.max(1, s.viewport.width), Math.max(1, s.viewport.height));
    itemSeqRef.current += 1;
    const maxZ = s.objects.reduce((m, o) => Math.max(m, o.z), 0);
    const txt: TextObj = {
      id: crypto.randomUUID(),
      kind: 'text',
      x: Math.round(view.cx - 80),
      y: Math.round(view.cy - 40),
      w: 180,
      h: 72,
      z: maxZ + 1,
      rev: 1,
      text: 'Note',
      fontSize: 16,
      color: '#f8fafc',
    };
    sendObjectAdd(rt.boardStore, txt, rt.send, true);
  };

  const handleBucketColor = (color: string) => {
    const id = selectedIds[0];
    if (!id) return;
    const prev = rt.boardStore.getState().replica.getObject(id);
    if (!prev || prev.kind !== 'bucket') return;
    sendObjectUpdate(rt.boardStore, id, { color }, rt.send);
  };

  const tools: readonly { id: BoardTool; label: string; icon: React.ComponentType<{ className?: string }> }[] =
    isTrainer
      ? [
          { id: 'select', label: 'Select', icon: MousePointer2 },
          { id: 'pen', label: 'Pen', icon: PenLine },
          { id: 'eraser', label: 'Eraser', icon: Eraser },
          { id: 'hand', label: 'Hand', icon: Hand },
        ]
      : [
          { id: 'select', label: 'Select', icon: MousePointer2 },
          { id: 'pen', label: 'Pen', icon: PenLine },
          { id: 'hand', label: 'Hand', icon: Hand },
        ];

  return (
    <div className="h-screen w-screen flex flex-col bg-neutral-950 text-neutral-100 overflow-hidden">
      <header className="h-14 border-b border-neutral-800 bg-neutral-900 px-3 flex items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex items-center gap-2">
          <span className="font-semibold">Live Session Studio</span>
          <span className="font-mono text-neutral-400">{roomId}</span>
          <span className="px-2 py-0.5 rounded bg-neutral-800 uppercase">{role}</span>
          <span data-testid="connection-status" className="px-2 py-0.5 rounded bg-neutral-800 text-neutral-300">
            {connectionStatus}
            {lastError ? ` (${lastError})` : ''}
          </span>
          <span data-testid="peer-state" className="px-2 py-0.5 rounded bg-neutral-800 text-neutral-300">
            peer: {peerState}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {tools.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              data-testid={`tool-${id}`}
              onClick={() => rt.boardStore.getState().setTool(id)}
              className={`px-2 py-1 rounded flex items-center gap-1 border ${
                tool === id
                  ? 'bg-sky-600 border-sky-400 text-white'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}

          {isTrainer && (
            <>
              <button
                type="button"
                data-testid="add-bucket"
                onClick={addBucket}
                className="px-2 py-1 rounded bg-neutral-800 border border-neutral-700 flex items-center gap-1"
              >
                <PackagePlus className="w-3.5 h-3.5" />
                Bucket
              </button>
              <button
                type="button"
                data-testid="add-image"
                onClick={addImage}
                className="px-2 py-1 rounded bg-neutral-800 border border-neutral-700 flex items-center gap-1"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                Image
              </button>
              <button
                type="button"
                data-testid="add-text"
                onClick={addText}
                className="px-2 py-1 rounded bg-neutral-800 border border-neutral-700 flex items-center gap-1"
              >
                <Type className="w-3.5 h-3.5" />
                Text
              </button>
              <button
                type="button"
                data-testid="undo-btn"
                disabled={undoCount === 0}
                onClick={() => performUndo(rt.boardStore, rt.send)}
                className="px-2 py-1 rounded bg-neutral-800 border border-neutral-700 disabled:opacity-40"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-testid="redo-btn"
                disabled={redoCount === 0}
                onClick={() => performRedo(rt.boardStore, rt.send)}
                className="px-2 py-1 rounded bg-neutral-800 border border-neutral-700 disabled:opacity-40"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <div className="flex items-center gap-1">
                {BUCKET_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => handleBucketColor(c)}
                    style={{ backgroundColor: c }}
                    className="w-3.5 h-3.5 rounded-full border border-white/40"
                  />
                ))}
              </div>
              {(['select', 'drag', 'draw', 'view'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  data-testid={k === 'view' ? 'toggle-learner-view' : `toggle-learner-${k}`}
                  onClick={() => toggleAccess(k)}
                  className={`px-2 py-1 rounded border ${
                    toolAccess[k]
                      ? 'bg-emerald-700/80 border-emerald-500 text-white'
                      : 'bg-neutral-800 border-neutral-700 text-neutral-300'
                  }`}
                >
                  {k === 'view' && <Eye className="w-3 h-3 inline mr-1" />}
                  {k}
                </button>
              ))}
              {!confirmEnd ? (
                <button
                  type="button"
                  data-testid="end-session-btn"
                  onClick={() => setConfirmEnd(true)}
                  className="px-2.5 py-1 rounded bg-rose-700 hover:bg-rose-600 text-white font-medium"
                >
                  End
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="confirm-end-session-btn"
                  onClick={() => void onEndSession()}
                  className="px-2.5 py-1 rounded bg-rose-600 text-white font-bold"
                >
                  Confirm End
                </button>
              )}
            </>
          )}

          {!isTrainer && learnerMovedAway && (
            <button
              type="button"
              data-testid="back-to-trainer-btn"
              onClick={() => rt.viewSync.backToTrainerView()}
              className="px-2.5 py-1 rounded bg-sky-600 text-white"
            >
              Back to trainer&apos;s view
            </button>
          )}
        </div>
      </header>

      <div className="relative flex-1 overflow-hidden">
        <BoardViewport
          store={rt.boardStore}
          viewSync={rt.viewSync}
          send={rt.send}
          testId="session-board"
          className="w-full h-full"
        />

        {isTrainer && learnerWaitingModal && (
          <div
            data-testid="admit-modal"
            className="absolute top-4 right-4 z-50 w-72 rounded-xl border border-neutral-700 bg-neutral-900 p-4 shadow-2xl space-y-3"
          >
            <h2 className="text-sm font-semibold">Learner Waiting</h2>
            <p className="text-xs text-neutral-400">
              A learner joined the waiting room. Admit or reject?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                data-testid="admit-btn"
                onClick={() => void onAdmit()}
                className="flex-1 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white"
              >
                Admit
              </button>
              <button
                type="button"
                data-testid="reject-btn"
                onClick={() => void onReject()}
                className="flex-1 py-1.5 rounded bg-rose-700 hover:bg-rose-600 text-xs font-medium text-white"
              >
                Reject
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
