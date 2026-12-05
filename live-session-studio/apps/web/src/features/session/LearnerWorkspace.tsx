import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand';
import {
  Hand, Hourglass, Lock, LogOut, Maximize, Mic, MicOff, Minimize, Minus, MousePointer2, PenLine, RotateCw, UserRound, Video, VideoOff,
} from 'lucide-react';
import { Button, Dialog, IconButton, Pill, Popover } from '../../ui/primitives';
import { ThemeButton } from '../../ui/ThemeProvider';
import { useToast } from '../../ui/Toast';
import { BoardViewport } from '../board/BoardViewport';
import type { SessionRuntime } from './RoomPages';
import { ExpandPeerVideo, MediaDiagnostics, MediaSettings, VideoTile } from './media/MediaControls';
import type { SessionMedia } from './media/usePeerConnection';
import { sessionStrings } from './sessionStrings';
import { SnapCard } from './SnapCard';
import { penColours, Swatches } from './TrainerBoardControls';
import { trainerStrings } from './trainerStrings';
import type { TransportStatus } from './transport';
import { MessageIsland } from './widgets/MessageIsland';
import { SharedWidgets } from './widgets/SharedWidgets';
import { widgetCopy } from './widgets/widgetsStrings';
import './sessionWorkspace.css';
import { ShortcutHelp, TeachingTools } from './TeachingTools';
import { useTrainerKeys } from './TrainerBoardControls';
import { shortcutLabel } from '../board/shortcuts';
import { Highlighter } from 'lucide-react';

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
  const color = useStore(rt.boardStore, (state) => state.penColor);
  const highlighterColor = useStore(rt.boardStore, (state) => state.highlighterColor);
  const movedAway = useStore(rt.boardStore, (state) => state.learnerMovedAway);
  const frozen = useStore(rt.boardStore, (state) => state.ephemeralState.freeze?.frozen === true);
  const waiting = useStore(rt.boardStore, (state) => state.ephemeralState.wait?.on === true);
  const blocked = frozen || waiting;
  const [minimized, setMinimized] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [leave, setLeave] = useState(false);
  const { mic, camera } = media.devices.enabled;
  const [fullscreen, setFullscreen] = useState(false);
  const videoCard = useRef<HTMLDivElement>(null);
  const freezePrompted = useRef(false);
  const showToast = useToast();
  const hasFullscreen = document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === 'function';

  useEffect(() => {
    if (((tool === 'pen' || tool === 'highlighter' || tool === 'laser') && !access.draw) || (tool === 'hand' && !access.view)) rt.boardStore.getState().setTool('select');
  }, [rt, access, tool]);

  useEffect(() => {
    if (blocked) {
      setLeave(false);
      setPaletteOpen(false);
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

  const selectPenColor = (value: string) => {
    const board = rt.boardStore.getState();
    board.setPenColor(value);
    board.setTool('pen');
    setPaletteOpen(false);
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
        <SnapCard cardRef={videoCard} className={`learner-video ${minimized ? 'minimized' : ''}`} testId="trainer-video-card">
          {minimized && (
            <IconButton label={copy.restoreVideo} onClick={() => setMinimized(false)}><UserRound aria-hidden /></IconButton>
          )}
          <div className="learner-video-content" hidden={minimized}>
            <VideoTile name={copy.trainer} stream={media.peer.remoteStream} status={media.peer.remoteState} testId="trainer-video-tile" />
            <div className="learner-video-actions">
              {!blocked && <ExpandPeerVideo name={copy.trainer} roleLabel={copy.trainer} peer={media.peer} />}
              <IconButton label={copy.minimizeVideo} onClick={() => setMinimized(true)}><Minus aria-hidden /></IconButton>
            </div>
          </div>
        </SnapCard>
        {access.view && movedAway && <Button className="learner-return" data-testid="back-to-trainer-btn"
          onClick={() => rt.viewSync.backToTrainerView()}>{sessionStrings.backToTrainer}</Button>}
        {(access.select || access.draw || access.view) && <div className="learner-tools" role="group" aria-label={copy.boardTools}>
          {access.select && <IconButton label={copy.select} title={shortcutLabel('select')} aria-pressed={tool === 'select'} data-testid="tool-select"
            onClick={() => rt.boardStore.getState().setTool('select')}><MousePointer2 aria-hidden /></IconButton>}
          {access.view && <IconButton label={copy.hand} title={shortcutLabel('hand')} aria-pressed={tool === 'hand'} data-testid="tool-hand"
            onClick={() => rt.boardStore.getState().setTool('hand')}><Hand aria-hidden /></IconButton>}
          {access.draw && <div className="learner-palette" data-testid="learner-palette">
            <IconButton label={copy.pen} title={shortcutLabel('pen')} aria-pressed={tool === 'pen'} data-testid="tool-pen"
              onClick={() => rt.boardStore.getState().setTool('pen')}><PenLine aria-hidden /></IconButton>
            <IconButton label="Highlighter" title={shortcutLabel('highlighter')} aria-pressed={tool === 'highlighter'}
              onClick={() => rt.boardStore.getState().setTool('highlighter')}><Highlighter aria-hidden /></IconButton>
            <Popover label={copy.penColor} side="right" open={paletteOpen} onOpenChange={setPaletteOpen} trigger={
              <IconButton label={copy.penColor} className="session-swatch"
                style={{ '--swatch': color === 'ink' ? 'var(--studio-ink)' : color } as CSSProperties} />
            }>
              <Swatches colours={penColours} labels={trainerStrings.colours} value={color} onChange={selectPenColor} />
              <Swatches colours={['#facc15', '#4ade80', '#f472b6', '#60a5fa']} labels={['Yellow highlighter', 'Green highlighter', 'Pink highlighter', 'Blue highlighter']}
                value={highlighterColor} onChange={(next) => {
                  rt.boardStore.getState().setHighlighterColor(next); rt.boardStore.getState().setTool('highlighter'); setPaletteOpen(false);
                }} />
            </Popover>
          </div>}
        </div>}
        <div className="learner-control-wrap"><div className="learner-controls" role="group" aria-label={copy.controls}>
          <TeachingTools rt={rt} trainer={false} />
          <IconButton label={mic ? copy.disableMic : copy.enableMic} onClick={() => media.devices.toggle('mic')} aria-pressed={mic}>
            {mic ? <Mic aria-hidden /> : <MicOff aria-hidden />}
          </IconButton>
          <IconButton label={camera ? copy.disableCamera : copy.enableCamera} onClick={() => media.devices.toggle('camera')} aria-pressed={camera}>
            {camera ? <Video aria-hidden /> : <VideoOff aria-hidden />}
          </IconButton>
          <MediaSettings devices={media.devices} />
          {hasFullscreen && <IconButton label={fullscreen ? copy.exitFullscreen : copy.fullscreen} onClick={() => void toggleFullscreen()}>
            {fullscreen ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
          </IconButton>}
          <Button onClick={() => setLeave(true)}><LogOut aria-hidden />{copy.leave}</Button>
        </div></div>
        <MediaDiagnostics peer={media.peer} />
        <MessageIsland rt={rt} />
        <SharedWidgets rt={rt} trainer={false} videoCard={videoCard} />
        </div>
        {blocked && <div className="widget-blocking" role="status" data-testid={frozen ? 'freeze-overlay' : 'wait-overlay'} onPointerDown={freezeFullscreen}>
          {frozen ? <Lock aria-hidden /> : <Hourglass aria-hidden />}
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
