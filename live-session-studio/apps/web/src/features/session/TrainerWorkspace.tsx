import { useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { useStore } from 'zustand';
import { ChevronDown, ChevronUp, GripVertical, LayoutGrid, Video, VideoOff } from 'lucide-react';
import type { BucketObj, ToolAccess } from '@live-session-studio/protocol';
import { Button, Dialog, IconButton, Pill, Popover, Toggle } from '../../ui/primitives';
import { Icon } from '../../ui/icons';
import { ThemeButton } from '../../ui/ThemeProvider';
import { BoardViewport } from '../board/BoardViewport';
import { sendObjectAdd } from '../board/boardActions';
import { BUCKET_DEFAULT_HEIGHT, BUCKET_DEFAULT_WIDTH, findFirstFreeBucketSpot } from '../board/bucketLayout';
import { toView } from '../board/camera';
import { OptionsBar, BUCKET_COLOURS } from '../board/tools/OptionsBar';
import { ToolRail } from '../board/tools/ToolRail';
import { createToolSettingsStore, syncToolSettingsToBoard } from '../board/tools/toolSettingsStore';
import { getRoomInfo } from './api';
import { ExpandPeerVideo, MediaDiagnostics, MediaSettings, VideoTile } from './media/MediaControls';
import type { SessionMedia } from './media/usePeerConnection';
import type { SessionRuntime } from './RoomPages';
import { sessionStrings } from './sessionStrings';
import { SnapCard } from './SnapCard';
import { publish, useTrainerKeys, UndoRedoBar, ZoomControls } from './TrainerBoardControls';
import { TrainerPanels, type TrainerPanelId } from './TrainerPanels';
import { trainerStrings as copy } from './trainerStrings';
import type { TransportStatus } from './transport';
import { Balloon, SharedWidgets } from './widgets/SharedWidgets';
import './sessionWorkspace.css';
import { PointersControl, ShortcutHelp } from './TeachingTools';
import { SignalInbox } from './LearnerSignals';
import { Circle, Smile, Star } from 'lucide-react';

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
  return <>{copy.live} · <span className="tabular-nums" ref={stamp} /></>;
}

function TrainerVideo({ learnerName, learnerPresent, media, cardRef }: {
  learnerName: string; learnerPresent: boolean; media: SessionMedia; cardRef: Ref<HTMLDivElement>;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [selfView, showSelfView] = useState(true);
  const hasTwoVideos = learnerPresent && selfView;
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
    <div className="trainer-video-tiles" data-pair={hasTwoVideos} hidden={collapsed || (!learnerPresent && !selfView)}>
      {learnerPresent && <div className="trainer-remote-video">
        <VideoTile name={learnerName} stream={media.peer.remoteStream} status={media.peer.remoteState} testId="learner-video-tile" />
        {!collapsed && <ExpandPeerVideo name={learnerName} roleLabel={copy.learner} peer={media.peer} />}
      </div>}
      {!collapsed && selfView && <VideoTile name={copy.you} stream={media.devices.stream} status={media.devices.enabled} local testId="trainer-self-video-tile" />}
    </div>
  </SnapCard>;
}

const permissionKeys: Array<keyof ToolAccess> = ['select', 'drag', 'draw', 'view'];
const stickers = [Circle, Smile, Balloon, Star] as const;
const stickerTypes = ['bubbles', 'smileys', 'balloons', 'stars'] as const;
const praiseTypes = ['good_job', 'wow', 'doing_well', 'thank_you', 'loved_it', 'relax'] as const;

export function TrainerWorkspace({ rt, media, roomId, token, connectionStatus, peerState, learnerWaiting, onAdmit, onReject, onEnd }: Props) {
  const [startedAt, setStartedAt] = useState(Date.now);
  const [learnerName, setLearnerName] = useState<string>(copy.learner);
  const [endOpen, setEndOpen] = useState(false);
  const [activePanel, setActivePanel] = useState<TrainerPanelId | null>(null);
  const videoCard = useRef<HTMLDivElement>(null);
  const bucketSeq = useRef(0);
  const settingsStore = useMemo(() => createToolSettingsStore('trainer'), []);
  const freeze = useStore(rt.boardStore, (state) => state.ephemeralState.freeze?.frozen === true);
  const wait = useStore(rt.boardStore, (state) => state.ephemeralState.wait?.on === true);
  const access = useStore(rt.boardStore, (state) => state.toolAccess);
  const signalSound = useStore(rt.boardStore, (state) => state.signalSound);
  const stopwatch = useStore(rt.boardStore, (state) => state.ephemeralState.stopwatch);
  const music = useStore(rt.boardStore, (state) => state.ephemeralState.music);
  const calculator = useStore(rt.boardStore, (state) => state.ephemeralState.calculator);
  const { mic, camera } = media.devices.enabled;
  const track = typeof music?.track === 'string' ? music.track : '1';
  const volume = typeof music?.volume === 'number' ? music.volume : 0.35;
  const musicPlaying = music?.action !== undefined && music.action !== 'stop';
  const setMusic = (nextTrack: string, nextVolume: number) => publish(rt, 'music', { action: 'play', track: nextTrack, volume: nextVolume });

  useTrainerKeys(rt);

  useEffect(() => {
    syncToolSettingsToBoard(rt.boardStore.getState().tool, settingsStore.getState(), rt.boardStore);
    return rt.boardStore.subscribe((state, prev) => {
      if (state.tool !== prev.tool) {
        syncToolSettingsToBoard(state.tool, settingsStore.getState(), rt.boardStore);
      }
    });
  }, [rt, settingsStore]);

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
    const leftInset = video?.dataset['corner']?.endsWith('left') ? video.offsetLeft + video.offsetWidth + 18 : 74;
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

  const togglePermission = (key: keyof ToolAccess) => {
    const board = rt.boardStore.getState();
    const next = { ...board.toolAccess, [key]: !board.toolAccess[key] };
    board.setToolAccess(next);
    rt.send('trainer', 'tool_access', next);
  };

  const bringLearnerHere = () => {
    const state = rt.boardStore.getState();
    rt.viewSync.animateToView(toView(state.camera, state.viewport.width, state.viewport.height), 0, true);
  };
  const roomActions = [
    { key: 'freeze', label: freeze ? copy.unfreeze : copy.freeze, icon: Icon.Freeze, pressed: freeze, run: () => publish(rt, 'freeze', { frozen: !freeze }) },
    { key: 'wait', label: wait ? copy.endWait : copy.wait, icon: Icon.Wait, pressed: wait, run: () => publish(rt, 'wait', { on: !wait }) },
    { key: 'bring', label: 'Bring learner here', icon: Icon.BringLearnerHere, pressed: undefined, run: bringLearnerHere },
  ];

  return <>
    <main className="trainer-device-notice"><LayoutGrid aria-hidden /><h1>{copy.trainerDevice}</h1><p>{copy.trainerDeviceDescription}</p></main>
    <div className="session-workspace trainer-workspace">
      <header className="session-bar">
        <strong className="session-bar-title">{sessionStrings.studio}</strong>
        <Pill role="status" data-testid="connection-status" data-state={connectionStatus}>
          <span className="session-live-dot" data-live={connectionStatus === 'open'} aria-hidden />
          {connectionStatus === 'open' ? <SessionClock createdAt={startedAt} /> : sessionStrings.connection[connectionStatus]}
        </Pill>
        <div className="session-bar-actions">
          <div className="session-bar-group" role="group" aria-label="Media">
            <IconButton label={copy.mic} aria-pressed={mic} onClick={() => media.devices.toggle('mic')}>
              {mic ? <Icon.Mic aria-hidden /> : <Icon.MicOff aria-hidden />}
            </IconButton>
            <IconButton label={copy.camera} aria-pressed={camera} onClick={() => media.devices.toggle('camera')}>
              {camera ? <Icon.Camera aria-hidden /> : <Icon.CameraOff aria-hidden />}
            </IconButton>
            <MediaSettings devices={media.devices} signalSound={{ enabled: signalSound, onChange: (enabled) => rt.boardStore.getState().setSignalSound(enabled) }} />
          </div>

          <span className="bar-separator" aria-hidden />

          <div className="session-bar-group" role="group" aria-label="Classroom">
            <Popover label={copy.access} side="bottom" trigger={<IconButton label={copy.access} data-testid="learner-access-popover"><Icon.LearnerAccess aria-hidden /></IconButton>}>
              {permissionKeys.map((key) => (
                <div key={key} className="session-pop-row">
                  <span>{copy.permissions[key]}</span>
                  <Toggle label={copy.permissions[key]} checked={access[key]} onCheckedChange={() => togglePermission(key)} data-testid={`toggle-learner-${key}`} />
                </div>
              ))}
            </Popover>

            <Popover label={copy.engage} side="bottom" trigger={<IconButton label={copy.engage} data-testid="engage-popover"><Icon.Engage aria-hidden /></IconButton>}>
              <h3 className="session-pop-title">{copy.floating}</h3>
              <div className="session-reaction-grid">
                {stickers.map((StickerIcon, index) => (
                  <IconButton
                    key={stickerTypes[index]}
                    label={copy.stickers[index]!}
                    onClick={() => publish(rt, 'sticker', { type: stickerTypes[index], count: 8, waveId: crypto.randomUUID() })}
                  >
                    <StickerIcon aria-hidden />
                  </IconButton>
                ))}
              </div>
              <h3 className="session-pop-title">{copy.praise}</h3>
              <div className="session-praise-grid">
                {praiseTypes.map((type, index) => (
                  <Button key={type} onClick={() => publish(rt, 'reaction', { type })}>{copy.praiseMessages[index]}</Button>
                ))}
              </div>
            </Popover>

            <Popover label={copy.activities} side="bottom" trigger={<IconButton label={copy.activities} data-testid="activities-popover"><Icon.Activities aria-hidden /></IconButton>}>
              <div className="session-pop-row">
                <span>{copy.stopwatch}</span>
                <Toggle
                  label={copy.stopwatch}
                  checked={Boolean(stopwatch && stopwatch.open !== false)}
                  onCheckedChange={() => {
                    const open = !stopwatch || stopwatch.open === false;
                    const elapsed = typeof stopwatch?.elapsedMs === 'number' ? stopwatch.elapsedMs : 0;
                    const delta = typeof stopwatch?.startedAt === 'number' ? Date.now() - stopwatch.startedAt : 0;
                    publish(rt, 'stopwatch', { open, isRunning: false, elapsedMs: open ? elapsed : elapsed + Math.max(0, delta), startedAt: null });
                  }}
                />
              </div>
              <div className="session-pop-row">
                <span>{copy.music}</span>
                <Toggle
                  label={copy.music}
                  checked={musicPlaying}
                  onCheckedChange={() => (musicPlaying ? publish(rt, 'music', { action: 'stop', track, volume }) : setMusic(track, volume))}
                />
              </div>
              <label className="session-pop-row">
                {copy.track}
                <select
                  value={track}
                  onChange={(event) => {
                    if (musicPlaying) setMusic(event.target.value, volume);
                    else publish(rt, 'music', { action: 'stop', track: event.target.value, volume });
                  }}
                >
                  {copy.tracks.map((name, index) => <option key={name} value={String(index + 1)}>{name}</option>)}
                </select>
              </label>
              <label className="session-pop-row">
                {copy.volume}
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={volume}
                  onChange={(event) => {
                    if (musicPlaying) setMusic(track, event.target.valueAsNumber);
                    else publish(rt, 'music', { action: 'stop', track, volume: event.target.valueAsNumber });
                  }}
                />
              </label>
              <div className="session-pop-row">
                <span>{copy.calculator}</span>
                <Toggle
                  label={copy.calculator}
                  checked={calculator?.isOpen === true}
                  onCheckedChange={() => publish(rt, 'calculator', { ...calculator, isOpen: calculator?.isOpen !== true, display: calculator?.display ?? '0', allowed: false })}
                />
              </div>
            </Popover>

            {roomActions.map(({ key, label, icon: ActionIcon, pressed, run }) => (
              <IconButton key={key} className="topbar-room-action" label={label} aria-pressed={pressed} onClick={run}>
                <ActionIcon aria-hidden />
              </IconButton>
            ))}
            <SignalInbox rt={rt} />
            <span className="topbar-collapse-item"><PointersControl rt={rt} /></span>
          </div>

          <span className="bar-separator" aria-hidden />

          <div className="session-bar-group" role="group" aria-label="Session utilities">
            <span className="topbar-collapse-item"><ShortcutHelp trainer /></span>
            <span className="topbar-collapse-item"><ThemeButton /></span>
            <span className="topbar-overflow-btn">
              <Popover label="More tools" side="bottom" trigger={<IconButton label="More tools" data-testid="topbar-overflow"><Icon.More aria-hidden /></IconButton>}>
                <div className="teaching-tool-grid">
                  <div className="session-pop-row"><span>Pointers</span><PointersControl rt={rt} /></div>
                  <div className="session-pop-row"><span>Shortcuts</span><ShortcutHelp trainer /></div>
                  <div className="session-pop-row"><span>Theme</span><ThemeButton /></div>
                  {roomActions.map(({ key, label, icon: ActionIcon, pressed, run }) => (
                    <Button key={key} className="topbar-room-action-overflow" aria-pressed={pressed} onClick={run}>
                      <ActionIcon aria-hidden />{label}
                    </Button>
                  ))}
                </div>
              </Popover>
            </span>
            <Button className="session-end" data-testid="end-session-btn" aria-label={copy.end} onClick={() => setEndOpen(true)}>
              <Icon.End aria-hidden />
              <span>End</span>
            </Button>
          </div>
        </div>
      </header>
      <div className="session-stage">
        <BoardViewport store={rt.boardStore} viewSync={rt.viewSync} send={rt.send} testId="session-board"
          className="session-canvas" showWorldGrid={false} />
        <div className="session-corner">
          <TrainerVideo cardRef={videoCard} learnerName={learnerName} learnerPresent={peerState === 'connected' || peerState === 'admitted'} media={media} />
          <ToolRail
            boardStore={rt.boardStore}
            settingsStore={settingsStore}
            onOpenContent={() => setActivePanel('content')}
            onAddBucket={() => addBucket(BUCKET_COLOURS[0]!)}
          />
        </div>
        <TrainerPanels rt={rt} active={activePanel} onActiveChange={setActivePanel} />
        <OptionsBar boardStore={rt.boardStore} settingsStore={settingsStore} send={rt.send} />
        <UndoRedoBar rt={rt} />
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
