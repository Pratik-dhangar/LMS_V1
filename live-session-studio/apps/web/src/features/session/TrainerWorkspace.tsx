import { useEffect, useRef, useState, type Ref } from 'react';
import { useStore } from 'zustand';
import { ChevronDown, ChevronUp, GripVertical, Hourglass, LayoutGrid, Lock, Power, Unlock, Video, VideoOff } from 'lucide-react';
import type { BucketObj } from '@live-session-studio/protocol';
import { Button, Dialog, IconButton, Pill } from '../../ui/primitives';
import { ThemeButton } from '../../ui/ThemeProvider';
import { BoardViewport } from '../board/BoardViewport';
import { sendObjectAdd } from '../board/boardActions';
import { BUCKET_DEFAULT_HEIGHT, BUCKET_DEFAULT_WIDTH, findFirstFreeBucketSpot } from '../board/bucketLayout';
import { toView } from '../board/camera';
import { getRoomInfo } from './api';
import { ExpandPeerVideo, MediaDiagnostics, VideoTile } from './media/MediaControls';
import type { SessionMedia } from './media/usePeerConnection';
import type { SessionRuntime } from './RoomPages';
import { sessionStrings } from './sessionStrings';
import { SnapCard } from './SnapCard';
import { publish, useTrainerKeys, ZoomControls } from './TrainerBoardControls';
import { TrainerDock } from './TrainerDock';
import { TrainerPanels } from './TrainerPanels';
import { trainerStrings as copy } from './trainerStrings';
import type { TransportStatus } from './transport';
import { SharedWidgets } from './widgets/SharedWidgets';
import './sessionWorkspace.css';
import { PointersControl, ShortcutHelp } from './TeachingTools';
import { SignalInbox } from './LearnerSignals';

type Props = {
  rt: SessionRuntime;
  media: SessionMedia;
  roomId: string;
  token: string;
  connectionStatus: TransportStatus;
  peerState: string;
  learnerWaiting: boolean;
  onAdmit: () => Promise<void>;
  onReject: () => Promise<void>;
  onEnd: () => Promise<void>;
};

function SessionClock({ createdAt }: { createdAt: number }) {
  const stamp = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const format = (value: number) => String(value).padStart(2, '0');
    const update = () => {
      const seconds = Math.max(0, Math.floor((Date.now() - createdAt) / 1000));
      if (stamp.current) stamp.current.textContent = `${format(Math.floor(seconds / 60))}:${format(seconds % 60)}`;
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [createdAt]);
  return <Pill><span className="session-live-dot" />{copy.live} · <span className="tabular-nums" ref={stamp} /></Pill>;
}

function TrainerVideo({ learnerName, learnerPresent, media, cardRef }: {
  learnerName: string; learnerPresent: boolean; media: SessionMedia; cardRef: Ref<HTMLDivElement>;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [selfView, showSelfView] = useState(true);
  return <SnapCard cardRef={cardRef} className={`trainer-video ${collapsed ? 'collapsed' : ''}`} testId="trainer-video-card">
    <div className="trainer-video-header">
      <GripVertical size={16} aria-hidden />
      <span className="session-live-dot" data-live={learnerPresent} />
      <strong>{learnerPresent ? learnerName : copy.you}</strong>
      <IconButton label={selfView ? copy.hideSelfView : copy.selfView} variant="ghost" onClick={() => showSelfView(!selfView)}>
        {selfView ? <VideoOff aria-hidden /> : <Video aria-hidden />}
      </IconButton>
      <IconButton label={collapsed ? copy.expandVideo : copy.collapseVideo} variant="ghost" onClick={() => setCollapsed(!collapsed)}>
        {collapsed ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
      </IconButton>
    </div>
    {learnerPresent && <div className="trainer-remote-video" hidden={collapsed}>
      <VideoTile name={learnerName} stream={media.peer.remoteStream} status={media.peer.remoteState} testId="learner-video-tile" />
      {!collapsed && <ExpandPeerVideo name={learnerName} roleLabel={copy.learner} peer={media.peer} />}
    </div>}
    {!collapsed && selfView && <VideoTile name={copy.you} stream={media.devices.stream} status={media.devices.enabled} local testId="trainer-self-video-tile" />}
  </SnapCard>;
}

export function TrainerWorkspace({ rt, media, roomId, token, connectionStatus, peerState, learnerWaiting, onAdmit, onReject, onEnd }: Props) {
  const [startedAt, setStartedAt] = useState(Date.now);
  const [learnerName, setLearnerName] = useState<string>(copy.learner);
  const [endOpen, setEndOpen] = useState(false);
  const videoCard = useRef<HTMLDivElement>(null);
  const bucketSeq = useRef(0);
  const freeze = useStore(rt.boardStore, (state) => state.ephemeralState.freeze?.frozen === true);
  const wait = useStore(rt.boardStore, (state) => state.ephemeralState.wait?.on === true);
  useTrainerKeys(rt);

  useEffect(() => {
    if (connectionStatus !== 'open') return;
    const controller = new AbortController();
    void getRoomInfo(roomId, token, controller.signal).then((room) => {
      if (controller.signal.aborted) return;
      setStartedAt(room.createdAt);
      setLearnerName(room.learnerName || copy.learner);
    }).catch(() => { /* Board access comes from the WebSocket. */ });
    return () => controller.abort();
  }, [connectionStatus, peerState, roomId, token]);

  const addBucket = (color: string) => {
    rt.viewSync.finishProgrammaticView();
    const state = rt.boardStore.getState();
    const view = toView(state.camera, state.viewport.width, state.viewport.height);
    const buckets = state.objects.filter((object): object is BucketObj => object.kind === 'bucket');
    const video = videoCard.current;
    const leftInset = video?.dataset['corner']?.endsWith('left') ? video.offsetWidth + 36 : 36;
    const insetX = Math.min(view.w * 0.36, leftInset / state.camera.scale);
    const insetY = Math.min(view.h * 0.2, 60 / state.camera.scale);
    const w = BUCKET_DEFAULT_WIDTH / state.camera.scale;
    const h = BUCKET_DEFAULT_HEIGHT / state.camera.scale;
    const spot = findFirstFreeBucketSpot({ ...view, cx: view.cx + insetX / 2, cy: view.cy + insetY / 2, w: view.w - insetX, h: view.h - insetY }, buckets, w, h);
    const number = ++bucketSeq.current;
    const bucket = sendObjectAdd(rt.boardStore, {
      id: crypto.randomUUID(), kind: 'bucket', ...spot, w, h, color, label: `${copy.bucket} ${number}`,
      z: state.objects.reduce((max, object) => Math.max(max, object.z), 0) + 1, rev: 1,
    }, rt.send);
    state.setSelection([bucket.id]);
  };

  return <>
    <main className="trainer-device-notice"><LayoutGrid aria-hidden /><h1>{copy.trainerDevice}</h1><p>{copy.trainerDeviceDescription}</p></main>
    <div className="session-workspace trainer-workspace">
      <header className="session-bar">
        <SessionClock createdAt={startedAt} />
        <Pill role="status" data-testid="connection-status" data-state={connectionStatus}>{sessionStrings.connection[connectionStatus]}</Pill>
        <div className="session-bar-actions">
          <SignalInbox rt={rt} />
          <PointersControl rt={rt} />
          <ShortcutHelp trainer />
          <Button aria-pressed={freeze} onClick={() => publish(rt, 'freeze', { frozen: !freeze })}>
            {freeze ? <Unlock aria-hidden /> : <Lock aria-hidden />}{freeze ? copy.unfreeze : copy.freeze}
          </Button>
          <Button aria-pressed={wait} onClick={() => publish(rt, 'wait', { on: !wait })}><Hourglass aria-hidden />{wait ? copy.endWait : copy.wait}</Button>
          <Button className="session-end" data-testid="end-session-btn" onClick={() => setEndOpen(true)}><Power aria-hidden />{copy.end}</Button>
          <ThemeButton />
        </div>
      </header>
      <div className="session-stage">
        <BoardViewport store={rt.boardStore} viewSync={rt.viewSync} send={rt.send} testId="session-board"
          className="session-canvas" showWorldGrid={false} />
        <TrainerVideo cardRef={videoCard} learnerName={learnerName} learnerPresent={peerState === 'connected' || peerState === 'admitted'} media={media} />
        <TrainerPanels rt={rt} />
        <TrainerDock rt={rt} addBucket={addBucket} devices={media.devices} />
        <ZoomControls rt={rt} />
        <MediaDiagnostics peer={media.peer} />
        <SharedWidgets rt={rt} trainer videoCard={videoCard} />
      </div>
      <Dialog open={learnerWaiting} title={learnerName} description={copy.admitDescription} contentClassName="session-admit-dialog">
        <div className="session-dialog-actions" data-testid="admit-modal">
          <Button data-testid="reject-btn" onClick={() => void onReject()}>{copy.reject}</Button>
          <Button variant="primary" data-testid="admit-btn" onClick={() => void onAdmit()}>{copy.admit}</Button>
        </div>
      </Dialog>
      <Dialog open={endOpen} onOpenChange={setEndOpen} title={copy.confirmEnd} description={copy.endDescription}>
        <div className="session-dialog-actions">
          <Button onClick={() => setEndOpen(false)}>{copy.cancel}</Button>
          <Button variant="primary" data-testid="confirm-end-session-btn" onClick={() => void onEnd()}>{copy.end}</Button>
        </div>
      </Dialog>
    </div>
  </>;
}
