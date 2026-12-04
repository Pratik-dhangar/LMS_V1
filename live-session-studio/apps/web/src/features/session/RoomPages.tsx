import React from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type {
  ProtocolMessage,
  Role,
} from '@live-session-studio/protocol';
import { useSessionStore } from '../../store/sessionStore';
import { Button, Pill } from '../../ui/primitives';
import { useToast } from '../../ui/Toast';
import { createBoardStore, type BoardState } from '../board/boardStore';
import type { RelayPayloadMap, RelayableMessageType } from '../board/loopbackRelay';
import { ViewSyncController, type SendRelayFn } from '../board/viewSync';
import {
  LAST_LEFT_ROOM_KEY,
  admitLearner,
  endRoom,
  loadRoomAuth,
  rejectLearner,
} from './api';
import { sessionStrings as copy } from './sessionStrings';
import type { TransportStatusEvent } from './transport';
import { LearnerWorkspace } from './LearnerWorkspace';
import { useMediaDevices } from './media/useMediaDevices';
import { usePeerConnection } from './media/usePeerConnection';
import { TrainerWorkspace } from './TrainerWorkspace';
import { WsTransport } from './wsTransport';

export interface SessionRuntime {
  roomId: string;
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
    runtimeRef.current = { roomId, boardStore, viewSync, transport, send };
  }
  const rt = runtimeRef.current;
  const leaveLearnerSession = () => {
    sessionStorage.setItem(LAST_LEFT_ROOM_KEY, roomId);
    rt?.transport.close('left');
    window.location.assign('/join');
  };
  const devices = useMediaDevices(Boolean(auth && admitted && !ended && !fatalReason));
  const peer = usePeerConnection(rt, auth?.role, devices);
  const media = { devices, peer };

  React.useEffect(() => {
    if (!auth || !rt) return;
    setSessionId(roomId);
    setRole(auth.role);
    window.__SESSION_RUNTIME__ = rt;
    let departureNotice: ReturnType<typeof setTimeout> | undefined;

    const unsubStatus = rt.transport.onStatus((ev: TransportStatusEvent) => {
      setConnectionState(ev.status, ev.reason ?? null, ev.retryCount);
      if (ev.status === 'closed' && ev.reason) {
        if (ev.reason === 'session ended') {
          setEnded(true);
        } else if (ev.reason !== 'closed' && ev.reason !== 'unmount' && ev.reason !== 'left') {
          setFatalReason(ev.reason);
        }
      } else if (ev.status === 'open') {
        setFatalReason(null);
      }
    });

    const unsubMsg = rt.transport.onMessage((msg: ProtocolMessage) => {
      if (msg.type === 'peer') {
        if (msg.payload.role !== auth.role) setPeerState(msg.payload.state);
        if (auth.role === 'trainer' && msg.payload.role === 'learner') {
          const { state, displayName, left } = msg.payload;
          setLearnerWaitingModal(state === 'waiting');
          clearTimeout(departureNotice);
          if (state === 'disconnected' && displayName) {
            const announce = () => showToast(copy.participantLeft(displayName), true);
            if (left) announce();
            else departureNotice = setTimeout(announce, 2500);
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
          .beginLiveStroke(msg.payload.id, msg.payload.color, msg.payload.width, msg.from ?? 'trainer', [], msg.payload.tool);
        return;
      }
      if (msg.type === 'stroke_points') {
        rt.boardStore.getState().appendLiveStrokePoints(msg.payload.id, msg.payload.pts);
        return;
      }

      rt.viewSync.handleIncoming(msg);
      rt.boardStore.getState().applyRemoteMessage(msg);
    });

    void rt.transport.connect();

    return () => {
      clearTimeout(departureNotice);
      unsubStatus();
      unsubMsg();
      rt.viewSync.dispose();
      rt.transport.close('unmount');
      delete window.__SESSION_RUNTIME__;
    };
  }, [auth, rt, roomId, setConnectionState, setPeerState, setRole, setSessionId, showToast]);


  if (!auth || !rt) {
    return <SessionStateScreen title={copy.noSession} description={copy.noSessionDescription}>
      <div className="session-dialog-actions">
        <a className="ui-button" href="/">{copy.createButton}</a>
        <a className="ui-button" href={`/join?roomId=${encodeURIComponent(roomId)}`}>{copy.joinButton}</a>
      </div>
    </SessionStateScreen>;
  }

  if (ended) {
    return <SessionStateScreen testId="session-ended-screen" title={copy.ended} description={copy.endedDescription}>
      <a className="ui-button" href="/">{copy.home}</a>
    </SessionStateScreen>;
  }

  if (fatalReason) {
    const removed = fatalReason === 'learner removed';
    const title = removed ? copy.removed : fatalReason === 'opened in another tab' ? copy.otherTab : copy.closed;
    return <SessionStateScreen testId="session-fatal-screen" title={title} description={removed ? copy.removedDescription : undefined}>
      {!removed && <p data-testid="session-fatal-reason">{fatalReason}</p>}
      <a className="ui-button" href="/">{copy.home}</a>
    </SessionStateScreen>;
  }

  if (auth.role === 'learner' && !admitted) {
    return <SessionStateScreen testId="learner-waiting-screen" title={copy.waiting} description={copy.waitingDescription}>
      <div><Pill role="status">{copy.connection[connectionStatus]}</Pill></div>
      <Button onClick={leaveLearnerSession}>{copy.leaveWaitingRoom}</Button>
    </SessionStateScreen>;
  }

  if (auth.role === 'learner') {
    return <LearnerWorkspace rt={rt} connectionStatus={connectionStatus} media={media} onLeave={leaveLearnerSession} />;
  }

  return (
    <TrainerWorkspace
      roomId={roomId}
      token={auth.token}
      rt={rt}
      media={media}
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

function SessionStateScreen({ testId, title, description, children }: {
  testId?: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return <main data-testid={testId} className="room-entry-main room-entry-recovery">
    <section className="room-entry-card session-state-card" aria-labelledby="session-state-title">
      <h1 id="session-state-title">{title}</h1>
      {description && <p>{description}</p>}
      {children}
    </section>
  </main>;
}
