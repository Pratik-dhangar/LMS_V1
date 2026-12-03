import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import {
  Hand, LogOut, Maximize, Mic, MicOff, Minimize, Minus, MousePointer2, PenLine, RotateCw, UserRound, Video, VideoOff,
} from 'lucide-react';
import { Button, Dialog, IconButton, Pill } from '../../ui/primitives';
import { ThemeButton } from '../../ui/ThemeProvider';
import { useToast } from '../../ui/Toast';
import { BoardViewport } from '../board/BoardViewport';
import type { SessionRuntime } from './RoomPages';
import { sessionStrings } from './sessionStrings';
import { SnapCard } from './SnapCard';
import { penColours, Swatches } from './TrainerBoardControls';
import { trainerStrings } from './trainerStrings';
import type { TransportStatus } from './transport';
import './sessionWorkspace.css';

const copy = {
  rotate: 'Rotate your device',
  landscape: 'Turn your phone sideways to see the board.',
  trainer: 'Trainer',
  minimizeVideo: 'Minimize trainer video',
  expandVideo: 'Expand trainer video',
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
} as const;

export function LearnerWorkspace({ rt, connectionStatus }: { rt: SessionRuntime; connectionStatus: TransportStatus }) {
  const access = useStore(rt.boardStore, (state) => state.toolAccess);
  const tool = useStore(rt.boardStore, (state) => state.tool);
  const color = useStore(rt.boardStore, (state) => state.penColor);
  const movedAway = useStore(rt.boardStore, (state) => state.learnerMovedAway);
  const [minimized, setMinimized] = useState(false);
  const [leave, setLeave] = useState(false);
  const [mic, setMic] = useState(true);
  const [camera, setCamera] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const showToast = useToast();
  const hasFullscreen = document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === 'function';

  useEffect(() => {
    if ((tool === 'pen' && !access.draw) || (tool === 'hand' && !access.view)) rt.boardStore.getState().setTool('select');
  }, [rt, access, tool]);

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

  return <>
    <main className="learner-rotate" data-testid="rotate-screen"><RotateCw aria-hidden /><h1>{copy.rotate}</h1><p>{copy.landscape}</p></main>
    <div className="session-workspace learner-workspace">
      <header className="session-bar learner-bar">
        <strong>{sessionStrings.studio}</strong>
        <Pill role="status" data-testid="connection-status" data-state={connectionStatus}>{sessionStrings.connection[connectionStatus]}</Pill>
        <div className="session-bar-actions"><ThemeButton /></div>
      </header>
      <main className="session-stage learner-stage">
        <BoardViewport store={rt.boardStore} viewSync={rt.viewSync} send={rt.send} testId="session-board"
          className="session-canvas" showWorldGrid={false} />
        <SnapCard className={`learner-video ${minimized ? 'minimized' : ''}`} testId="trainer-video-card">
          {minimized ? (
            <IconButton label={copy.expandVideo} onClick={() => setMinimized(false)}><UserRound aria-hidden /></IconButton>
          ) : (
            <div className="session-video-tile local" data-testid="trainer-video-tile">
              <UserRound aria-hidden /><span>{copy.trainer}</span>
              <IconButton label={copy.minimizeVideo} onClick={() => setMinimized(true)}><Minus aria-hidden /></IconButton>
            </div>
          )}
        </SnapCard>
        {access.view && movedAway && <Button className="learner-return" data-testid="back-to-trainer-btn"
          onClick={() => rt.viewSync.backToTrainerView()}>{sessionStrings.backToTrainer}</Button>}
        {(access.select || access.draw || access.view) && <div className="learner-tools" role="group" aria-label={copy.boardTools}>
          {access.select && <IconButton label={copy.select} aria-pressed={tool === 'select'} data-testid="tool-select"
            onClick={() => rt.boardStore.getState().setTool('select')}><MousePointer2 aria-hidden /></IconButton>}
          {access.view && <IconButton label={copy.hand} aria-pressed={tool === 'hand'} data-testid="tool-hand"
            onClick={() => rt.boardStore.getState().setTool('hand')}><Hand aria-hidden /></IconButton>}
          {access.draw && <div className="learner-palette" data-testid="learner-palette">
            <IconButton label={copy.pen} aria-pressed={tool === 'pen'} data-testid="tool-pen"
              onClick={() => rt.boardStore.getState().setTool('pen')}><PenLine aria-hidden /></IconButton>
            <Swatches colours={penColours} labels={trainerStrings.colours} value={color} onChange={(value) => {
              rt.boardStore.getState().setPenColor(value);
              rt.boardStore.getState().setTool('pen');
            }} />
          </div>}
        </div>}
        <div className="learner-control-wrap"><div className="learner-controls" role="group" aria-label={copy.controls}>
          <IconButton label={mic ? copy.disableMic : copy.enableMic} onClick={() => setMic(!mic)} aria-pressed={mic}>
            {mic ? <Mic aria-hidden /> : <MicOff aria-hidden />}
          </IconButton>
          <IconButton label={camera ? copy.disableCamera : copy.enableCamera} onClick={() => setCamera(!camera)} aria-pressed={camera}>
            {camera ? <Video aria-hidden /> : <VideoOff aria-hidden />}
          </IconButton>
          {hasFullscreen && <IconButton label={fullscreen ? copy.exitFullscreen : copy.fullscreen} onClick={() => void toggleFullscreen()}>
            {fullscreen ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
          </IconButton>}
          <Button onClick={() => setLeave(true)}><LogOut aria-hidden />{copy.leave}</Button>
        </div></div>
      </main>
      <Dialog title={copy.confirmLeave} description={copy.leaveDescription} open={leave} onOpenChange={setLeave}>
        <div className="session-dialog-actions">
          <Button onClick={() => setLeave(false)}>{copy.cancel}</Button>
          <Button variant="primary" onClick={() => { rt.transport.close('left'); window.location.assign('/join'); }}>{copy.leave}</Button>
        </div>
      </Dialog>
    </div>
  </>;
}
