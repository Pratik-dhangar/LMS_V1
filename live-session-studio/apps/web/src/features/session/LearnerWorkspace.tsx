import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { RotateCw } from 'lucide-react';
import { Button, Dialog, IconButton, Pill } from '../../ui/primitives';
import { Icon } from '../../ui/icons';
import { ThemeButton } from '../../ui/ThemeProvider';
import { useToast } from '../../ui/Toast';
import { BoardViewport } from '../board/BoardViewport';
import { OptionsBar } from '../board/tools/OptionsBar';
import { ToolRail } from '../board/tools/ToolRail';
import { createToolSettingsStore, syncToolSettingsToBoard } from '../board/tools/toolSettingsStore';
import type { SessionRuntime } from './RoomPages';
import { ExpandPeerVideo, MediaDiagnostics, MediaSettings, VideoTile } from './media/MediaControls';
import type { SessionMedia } from './media/usePeerConnection';
import { sessionStrings } from './sessionStrings';
import { SnapCard } from './SnapCard';
import type { TransportStatus } from './transport';
import { MessageIsland } from './widgets/MessageIsland';
import { SharedWidgets } from './widgets/SharedWidgets';
import { widgetCopy } from './widgets/widgetsStrings';
import './sessionWorkspace.css';
import { LearnerSignals } from './LearnerSignals';
import { ShortcutHelp } from './TeachingTools';
import { useTrainerKeys } from './TrainerBoardControls';

const copy = {
  rotate: 'Rotate your device',
  landscape: 'Turn your phone sideways to see the board.',
  trainer: 'Trainer',
  minimizeVideo: 'Minimize trainer video',
  restoreVideo: 'Show trainer video',
  enableMic: 'Turn on microphone',
  disableMic: 'Mute microphone',
  enableCamera: 'Turn on camera',
  disableCamera: 'Turn off camera',
  fullscreen: 'Full screen',
  exitFullscreen: 'Exit full screen',
  fullscreenUnavailable: 'Full screen is unavailable on this device.',
  controls: 'Session controls',
  boardTools: 'Board tools',
  leave: 'Leave',
  confirmLeave: 'Leave this session?',
  leaveDescription: 'Your connection to the trainer will close.',
  cancel: 'Stay',
  hand: 'Pan and zoom',
  select: 'Select items',
  pen: 'Draw',
  penColor: 'Choose pen color',
} as const;

export function LearnerWorkspace({ rt, connectionStatus, media, onLeave }: {
  rt: SessionRuntime;
  connectionStatus: TransportStatus;
  media: SessionMedia;
  onLeave: () => void;
}) {
  useTrainerKeys(rt);
  const access = useStore(rt.boardStore, (state) => state.toolAccess);
  const tool = useStore(rt.boardStore, (state) => state.tool);
  const movedAway = useStore(rt.boardStore, (state) => state.learnerMovedAway);
  const frozen = useStore(rt.boardStore, (state) => state.ephemeralState.freeze?.frozen === true);
  const waiting = useStore(rt.boardStore, (state) => state.ephemeralState.wait?.on === true);
  const blocked = frozen || waiting;
  const [minimized, setMinimized] = useState(false);
  const [leave, setLeave] = useState(false);
  const [isPhoneLandscape, setIsPhoneLandscape] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight < 520 : false,
  );
  const { mic, camera } = media.devices.enabled;
  const [fullscreen, setFullscreen] = useState(false);
  const videoCard = useRef<HTMLDivElement>(null);
  const freezePrompted = useRef(false);
  const showToast = useToast();
  const hasFullscreen = document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === 'function';
  const settingsStore = useMemo(() => createToolSettingsStore('learner'), []);

  useEffect(() => {
    syncToolSettingsToBoard(rt.boardStore.getState().tool, settingsStore.getState(), rt.boardStore);
    return rt.boardStore.subscribe((state, prev) => {
      if (state.tool !== prev.tool) {
        syncToolSettingsToBoard(state.tool, settingsStore.getState(), rt.boardStore);
      }
    });
  }, [rt, settingsStore]);

  useEffect(() => {
    const updateHeight = () => setIsPhoneLandscape(window.innerHeight < 520);
    window.addEventListener('resize', updateHeight);
    return () => window.removeEventListener('resize', updateHeight);
  }, []);

  useEffect(() => {
    if (((tool === 'pen' || tool === 'highlighter' || tool === 'laser') && !access.draw) || (tool === 'hand' && !access.view)) rt.boardStore.getState().setTool('select');
  }, [rt, access, tool]);

  useEffect(() => {
    if (blocked) {
      setLeave(false);
    }
  }, [blocked]);
  useEffect(() => { if (!frozen) freezePrompted.current = false; }, [frozen]);

  useEffect(() => {
    const report = () => setFullscreen(Boolean(document.fullscreenElement));
    report();
    document.addEventListener('fullscreenchange', report);
    return () => document.removeEventListener('fullscreenchange', report);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      showToast(copy.fullscreenUnavailable, true);
    }
  };

  const freezeFullscreen = () => {
    if (!frozen || !hasFullscreen || freezePrompted.current || document.fullscreenElement) return;
    freezePrompted.current = true;
    void toggleFullscreen();
  };

  return <>
    <main className="learner-rotate" data-testid="rotate-screen"><RotateCw aria-hidden /><h1>{copy.rotate}</h1><p>{copy.landscape}</p></main>
    <div className="session-workspace learner-workspace">
      <header className="session-bar learner-bar" inert={blocked}>
        <strong>{sessionStrings.studio}</strong>
        <Pill role="status" data-testid="connection-status" data-state={connectionStatus}>{sessionStrings.connection[connectionStatus]}</Pill>
        <div className="session-bar-actions"><ShortcutHelp trainer={false} /><ThemeButton /></div>
      </header>
      <main className="session-stage learner-stage">
        <div className="learner-interactive" inert={blocked}>
        <BoardViewport store={rt.boardStore} viewSync={rt.viewSync} send={rt.send} testId="session-board"
          className="session-canvas" showWorldGrid={false} />
        <div className="session-corner">
          <SnapCard cardRef={videoCard} className={`learner-video ${minimized ? 'minimized' : ''}`} testId="trainer-video-card">
            {minimized && (
              <IconButton label={copy.restoreVideo} onClick={() => setMinimized(false)}>
                <Icon.LearnerAccess aria-hidden />
              </IconButton>
            )}
            <div className="learner-video-content" hidden={minimized}>
              <VideoTile name={copy.trainer} stream={media.peer.remoteStream} status={media.peer.remoteState} testId="trainer-video-tile" />
              <div className="learner-video-actions">
                {!blocked && <ExpandPeerVideo name={copy.trainer} roleLabel={copy.trainer} peer={media.peer} />}
                <IconButton label={copy.minimizeVideo} onClick={() => setMinimized(true)}><Icon.ZoomOut aria-hidden /></IconButton>
              </div>
            </div>
          </SnapCard>
          <ToolRail boardStore={rt.boardStore} settingsStore={settingsStore} />
        </div>
        {access.view && movedAway && <Button className="learner-return" data-testid="back-to-trainer-btn"
          onClick={() => rt.viewSync.backToTrainerView()}>{sessionStrings.backToTrainer}</Button>}
        <OptionsBar
          boardStore={rt.boardStore}
          settingsStore={settingsStore}
          send={rt.send}
          variant={isPhoneLandscape ? 'flyout' : 'bar'}
        />
        <div className="learner-control-wrap"><div className="learner-controls" role="group" aria-label={copy.controls}>
          <IconButton label={mic ? copy.disableMic : copy.enableMic} onClick={() => media.devices.toggle('mic')} aria-pressed={mic}>
            {mic ? <Icon.Mic aria-hidden /> : <Icon.MicOff aria-hidden />}
          </IconButton>
          <IconButton label={camera ? copy.disableCamera : copy.enableCamera} onClick={() => media.devices.toggle('camera')} aria-pressed={camera}>
            {camera ? <Icon.Camera aria-hidden /> : <Icon.CameraOff aria-hidden />}
          </IconButton>
          <LearnerSignals rt={rt} />
          <MediaSettings devices={media.devices} />
          {hasFullscreen && <IconButton label={fullscreen ? copy.exitFullscreen : copy.fullscreen} onClick={() => void toggleFullscreen()}>
            {fullscreen ? <Icon.ExitFullscreen aria-hidden /> : <Icon.Fullscreen aria-hidden />}
          </IconButton>}
          <Button onClick={() => setLeave(true)}><Icon.Leave aria-hidden /><span>{copy.leave}</span></Button>
        </div></div>
        <MediaDiagnostics peer={media.peer} />
        <MessageIsland rt={rt} />
        <SharedWidgets rt={rt} trainer={false} videoCard={videoCard} />
        </div>
        {blocked && <div className="widget-blocking" role="status" data-testid={frozen ? 'freeze-overlay' : 'wait-overlay'} onPointerDown={freezeFullscreen}>
          {frozen ? <Icon.Freeze aria-hidden /> : <Icon.Wait aria-hidden />}
          <strong>{frozen ? widgetCopy.freeze : widgetCopy.wait}</strong>
          {frozen && <p>{widgetCopy.freezeDetail}</p>}
          {frozen && hasFullscreen && !fullscreen && <Button onClick={freezeFullscreen}>{widgetCopy.fullscreen}</Button>}
        </div>}
      </main>
      <Dialog title={copy.confirmLeave} description={copy.leaveDescription} open={leave} onOpenChange={setLeave}>
        <div className="session-dialog-actions">
          <Button onClick={() => setLeave(false)}>{copy.cancel}</Button>
          <Button variant="primary" onClick={onLeave}>{copy.leave}</Button>
        </div>
      </Dialog>
    </div>
  </>;
}
