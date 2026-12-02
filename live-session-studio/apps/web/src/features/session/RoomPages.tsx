import React from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { Hand, MousePointer2, PenLine } from 'lucide-react';
import type {
  ProtocolMessage,
  Role,
} from '@live-session-studio/protocol';
import { useSessionStore } from '../../store/sessionStore';
import { Button, Pill } from '../../ui/primitives';
import { ThemeButton } from '../../ui/ThemeProvider';
import { useToast } from '../../ui/Toast';
import { createBoardStore, type BoardState, type BoardTool } from '../board/boardStore';
import { BoardViewport } from '../board/BoardViewport';
import type { RelayPayloadMap, RelayableMessageType } from '../board/loopbackRelay';
import { ViewSyncController, type SendRelayFn } from '../board/viewSync';
import {
  admitLearner,
  endRoom,
  loadRoomAuth,
  rejectLearner,
  rejoinRoom,
  saveRoomAuth,
} from './api';
import { sessionStrings as copy } from './sessionStrings';
import type { TransportStatus, TransportStatusEvent } from './transport';
import { TrainerWorkspace } from './TrainerWorkspace';
import { WsTransport } from './wsTransport';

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

export const SessionPage: React.FC<{ roomId: string }> = ({ roomId }) => {
  const showToast = useToast();
  const auth = React.useMemo(() => loadRoomAuth(roomId), [roomId]);
  const [ended, setEnded] = React.useState(false);
  const [admitted, setAdmitted] = React.useState<boolean>(() => auth?.role === 'trainer');
  const [learnerWaitingModal, setLearnerWaitingModal] = React.useState(false);
  const [fatalReason, setFatalReason] = React.useState<string | null>(null);

  const { connectionStatus, peerState, setPeerState, setConnectionState, setSessionId, setRole } =
    useSessionStore();

  const runtimeRef = React.useRef<SessionRuntime | null>(null);
  if (runtimeRef.current === null && auth) {
    const boardStore = createBoardStore({
      width: typeof window !== 'undefined' ? window.innerWidth : 1440,
      height: typeof window !== 'undefined' ? Math.max(300, window.innerHeight - 56) : 844,
      role: auth.role,
      withDemoObjects: false,
    });
    boardStore.getState().setPenColor('ink');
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

  if (auth.role === 'learner') return <LearnerBoard rt={rt} connectionStatus={connectionStatus} />;

  return (
    <TrainerWorkspace
      roomId={roomId}
      token={auth.token}
      rt={rt}
      connectionStatus={connectionStatus}
      peerState={peerState}
      learnerWaiting={learnerWaitingModal}
      onAdmit={async () => {
        try {
          await admitLearner(roomId, auth.token);
          setLearnerWaitingModal(false);
        } catch (err) {
          showToast(err instanceof Error ? err.message : copy.actionError, true);
        }
      }}
      onReject={async () => {
        try {
          await rejectLearner(roomId, auth.token);
          setLearnerWaitingModal(false);
        } catch (err) {
          showToast(err instanceof Error ? err.message : copy.actionError, true);
        }
      }}
      onEnd={async () => {
        try {
          await endRoom(roomId, auth.token);
          setEnded(true);
        } catch (err) {
          showToast(err instanceof Error ? err.message : copy.actionError, true);
        }
      }}
    />
  );
};


const learnerTools = [
  { id: 'select', label: 'Select', Icon: MousePointer2 },
  { id: 'pen', label: 'Pen', Icon: PenLine },
  { id: 'hand', label: 'Hand', Icon: Hand },
] as const satisfies readonly { id: BoardTool; label: string; Icon: typeof Hand }[];

function LearnerBoard({ rt, connectionStatus }: { rt: SessionRuntime; connectionStatus: TransportStatus }) {
  const tool = useBoardSnapshot(rt.boardStore, React.useCallback((state) => state.tool, []));
  const movedAway = useBoardSnapshot(rt.boardStore, React.useCallback((state) => state.learnerMovedAway, []));
  return (
    <div className="h-screen w-screen flex flex-col bg-neutral-950 text-neutral-100 overflow-hidden">
      <header className="h-14 border-b border-neutral-800 bg-neutral-900 px-3 flex items-center gap-2 text-xs shrink-0">
        <Pill data-testid="connection-status" data-state={connectionStatus} role="status">{copy.connection[connectionStatus]}</Pill>
        <ThemeButton />
        {learnerTools.map(({ id, label, Icon }) => (
          <Button key={id} data-testid={`tool-${id}`} aria-pressed={tool === id} onClick={() => rt.boardStore.getState().setTool(id)}>
            <Icon aria-hidden />{label}
          </Button>
        ))}
        {movedAway && <Button data-testid="back-to-trainer-btn" onClick={() => rt.viewSync.backToTrainerView()}>{copy.backToTrainer}</Button>}
      </header>
      <div className="relative flex-1 overflow-hidden">
        <BoardViewport store={rt.boardStore} viewSync={rt.viewSync} send={rt.send} testId="session-board" className="w-full h-full bg-studio-subtle" />
      </div>
    </div>
  );
}
