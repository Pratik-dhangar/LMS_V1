import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, Circle, Eraser, Hand, LayoutGrid, Mic, MicOff, MousePointer2, Package, Palette, PenLine,
  Redo2, Smile, Sparkles, Star, Trash2, Type, Undo2, UserRound, Video, VideoOff,
} from 'lucide-react';
import type { ToolAccess } from '@live-session-studio/protocol';
import { Button, Dialog, IconButton, Popover, Toggle } from '../../ui/primitives';
import { performRedo, performUndo, sendClearBoard, sendObjectUpdate, updateObjectWithHistory } from '../board/boardActions';
import type { BoardTool } from '../board/boardStore';
import type { SessionRuntime } from './RoomPages';
import { MediaSettings } from './media/MediaControls';
import type { MediaDevices } from './media/useMediaDevices';
import { penColours, publish, removeSelection, Swatches } from './TrainerBoardControls';
import { trainerStrings as copy } from './trainerStrings';
import { Balloon } from './widgets/SharedWidgets';
import { TeachingTools } from './TeachingTools';
import { shortcutLabel } from '../board/shortcuts';

const tools = { pen: PenLine, eraser: Eraser, text: Type, hand: Hand, select: MousePointer2 };
const textSizes = [['S', 24], ['M', 36], ['L', 56], ['XL', 84]] as const;
const permissionKeys: Array<keyof ToolAccess> = ['select', 'drag', 'draw', 'view'];
const stickers = [Circle, Smile, Balloon, Star] as const;
const stickerTypes = ['bubbles', 'smileys', 'balloons', 'stars'] as const;
const praiseTypes = ['good_job', 'wow', 'doing_well', 'thank_you', 'loved_it', 'relax'] as const;
export const bucketColours = ['#7a5c3f', ...penColours.slice(1)];

function Group({ label, icon, children, testId }: { label: string; icon: ReactNode; children: ReactNode; testId: string }) {
  return <Popover label={label} side="top" trigger={
    <Button aria-label={label} title={label} data-testid={testId}>{icon}<span className="dock-label">{label}</span></Button>
  }>{children}</Popover>;
}

function ToggleRow({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: () => void; testId?: string }) {
  return <div className="session-pop-row"><span>{label}</span><Toggle label={label} checked={checked} onCheckedChange={onChange} data-testid={testId} /></div>;
}

export function TrainerDock({ rt, addBucket, devices }: { rt: SessionRuntime; addBucket: (color: string) => void; devices: MediaDevices }) {
  const dock = useRef<HTMLDivElement>(null);
  const currentTool = useStore(rt.boardStore, (state) => state.tool);
  const penColor = useStore(rt.boardStore, (state) => state.penColor);
  const penWidth = useStore(rt.boardStore, (state) => state.penWidthPx);
  const highlighterColor = useStore(rt.boardStore, (state) => state.highlighterColor);
  const shapeFill = useStore(rt.boardStore, (state) => state.shapeFill);
  const snapShapes = useStore(rt.boardStore, (state) => state.snapShapes);
  const signalSound = useStore(rt.boardStore, (state) => state.signalSound);
  const eraserSize = useStore(rt.boardStore, (state) => state.eraserSizePx);
  const access = useStore(rt.boardStore, (state) => state.toolAccess);
  const undoCount = useStore(rt.boardStore, (state) => state.undoCount);
  const redoCount = useStore(rt.boardStore, (state) => state.redoCount);
  const selection = useStore(rt.boardStore, (state) => state.selectedIds);
  const selectedBucket = useStore(rt.boardStore, (state) => state.objects.find((object) => object.kind === 'bucket' && object.id === state.selectedIds[0]));
  const selectedText = useStore(rt.boardStore, (state) => state.objects.find((object) => object.kind === 'text' && object.id === state.selectedIds[0]));
  const textFontSize = useStore(rt.boardStore, (state) => state.textFontSize);
  const textBold = useStore(rt.boardStore, (state) => state.textBold);
  const textAlign = useStore(rt.boardStore, (state) => state.textAlign);
  const scale = useStore(rt.boardStore, (state) => state.camera.scale);
  const stopwatch = useStore(rt.boardStore, (state) => state.ephemeralState.stopwatch);
  const music = useStore(rt.boardStore, (state) => state.ephemeralState.music);
  const calculator = useStore(rt.boardStore, (state) => state.ephemeralState.calculator);
  const [bucketColor, setBucketColor] = useState(bucketColours[0]!);
  const [clearOpen, setClearOpen] = useState(false);
  const { mic, camera } = devices.enabled;
  const track = typeof music?.track === 'string' ? music.track : '1';
  const volume = typeof music?.volume === 'number' ? music.volume : 0.35;
  const board = rt.boardStore.getState;

  useLayoutEffect(() => {
    const element = dock.current;
    const stage = element?.closest<HTMLElement>('.session-stage');
    if (!stage || !element) return;
    const update = () => stage.style.setProperty('--dock-offset', `${element.offsetHeight + 32}px`);
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => {
      observer.disconnect();
      stage.style.removeProperty('--dock-offset');
    };
  }, []);

  const togglePermission = (key: keyof ToolAccess) => {
    const next = { ...board().toolAccess, [key]: !board().toolAccess[key] };
    board().setToolAccess(next);
    rt.send('trainer', 'tool_access', next);
  };
  const musicPlaying = music?.action !== undefined && music.action !== 'stop';
  const setMusic = (nextTrack: string, nextVolume: number) => publish(rt, 'music', { action: 'play', track: nextTrack, volume: nextVolume });

  const activeTextBold = selectedText?.kind === 'text' ? Boolean(selectedText.bold) : textBold;
  const activeTextAlign = selectedText?.kind === 'text' ? (selectedText.align ?? 'left') : textAlign;
  const activeTextSizePx = selectedText?.kind === 'text' ? Math.round((selectedText.fontSize ?? 24) * scale) : textFontSize;

  return <>
    <div className="session-dock-wrap">
      {(currentTool === 'text' || selectedText?.kind === 'text') && (
        <div className="session-text-toolbar" role="toolbar" aria-label="Text formatting">
          {textSizes.map(([label, px]) => (
            <Button
              key={label}
              aria-label={`Text size ${label}`}
              aria-pressed={Math.abs(activeTextSizePx - px) <= 4}
              onClick={() => {
                board().setTextFontSize(px);
                const fontSize = px / board().camera.scale;
                if (selectedText?.kind === 'text') {
                  updateObjectWithHistory(rt.boardStore, selectedText.id, { fontSize }, rt.send);
                } else if (board().pendingTextDraft) {
                  board().setPendingTextDraft({ ...board().pendingTextDraft!, fontSize });
                }
              }}
            >
              {label}
            </Button>
          ))}
          <span className="dock-separator" aria-hidden />
          <IconButton
            label="Bold"
            aria-pressed={activeTextBold}
            onClick={() => {
              const next = !activeTextBold;
              board().setTextBold(next);
              if (selectedText?.kind === 'text') {
                updateObjectWithHistory(rt.boardStore, selectedText.id, { bold: next }, rt.send);
              } else if (board().pendingTextDraft) {
                board().setPendingTextDraft({ ...board().pendingTextDraft!, bold: next });
              }
            }}
          >
            <Bold aria-hidden />
          </IconButton>
          <IconButton
            label="Align left"
            aria-pressed={activeTextAlign === 'left'}
            onClick={() => {
              board().setTextAlign('left');
              if (selectedText?.kind === 'text') {
                updateObjectWithHistory(rt.boardStore, selectedText.id, { align: 'left' }, rt.send);
              } else if (board().pendingTextDraft) {
                board().setPendingTextDraft({ ...board().pendingTextDraft!, align: 'left' });
              }
            }}
          >
            <AlignLeft aria-hidden />
          </IconButton>
          <IconButton
            label="Align center"
            aria-pressed={activeTextAlign === 'center'}
            onClick={() => {
              board().setTextAlign('center');
              if (selectedText?.kind === 'text') {
                updateObjectWithHistory(rt.boardStore, selectedText.id, { align: 'center' }, rt.send);
              } else if (board().pendingTextDraft) {
                board().setPendingTextDraft({ ...board().pendingTextDraft!, align: 'center' });
              }
            }}
          >
            <AlignCenter aria-hidden />
          </IconButton>
          <IconButton
            label="Align right"
            aria-pressed={activeTextAlign === 'right'}
            onClick={() => {
              board().setTextAlign('right');
              if (selectedText?.kind === 'text') {
                updateObjectWithHistory(rt.boardStore, selectedText.id, { align: 'right' }, rt.send);
              } else if (board().pendingTextDraft) {
                board().setPendingTextDraft({ ...board().pendingTextDraft!, align: 'right' });
              }
            }}
          >
            <AlignRight aria-hidden />
          </IconButton>
        </div>
      )}
      <div ref={dock} className="session-dock" role="group" aria-label={copy.trainerTools}>
        <IconButton label={copy.mic} aria-pressed={mic} onClick={() => devices.toggle('mic')}>{mic ? <Mic aria-hidden /> : <MicOff aria-hidden />}</IconButton>
        <IconButton label={copy.camera} aria-pressed={camera} onClick={() => devices.toggle('camera')}>{camera ? <Video aria-hidden /> : <VideoOff aria-hidden />}</IconButton>
        <MediaSettings devices={devices} signalSound={{ enabled: signalSound, onChange: enabled => board().setSignalSound(enabled) }} />
        <TeachingTools rt={rt} trainer />
        <span className="dock-separator" aria-hidden />
        {Object.entries(tools).map(([id, Icon]) => <IconButton key={id} label={id === 'text' ? 'Text' : shortcutLabel(id as keyof typeof tools)} title={shortcutLabel(id as keyof typeof tools)} aria-pressed={currentTool === id}
          data-testid={`tool-${id}`} onClick={() => board().setTool(id as BoardTool)}><Icon aria-hidden /></IconButton>)}
        <Group label={copy.penStyle} icon={<Palette aria-hidden />} testId="pen-style-popover">
          <h3 className="session-pop-title">{copy.penColour}</h3>
          <Swatches colours={penColours} labels={copy.colours} value={penColor} onChange={(color) => {
            board().setPenColor(color);
            const selected = board().objects.filter((item) => selection.includes(item.id) && (item.kind === 'shape' || item.kind === 'arrow'));
            for (const item of selected) updateObjectWithHistory(rt.boardStore, item.id, { stroke: color === 'ink' ? '#334155' : color }, rt.send);
            if (!selected.length) board().setTool('pen');
          }} />
          <h3 className="session-pop-title">Highlighter colour</h3>
          <Swatches colours={['#facc15', '#4ade80', '#f472b6', '#60a5fa']} labels={['Yellow highlighter', 'Green highlighter', 'Pink highlighter', 'Blue highlighter']}
            value={highlighterColor} onChange={(color) => { board().setHighlighterColor(color); board().setTool('highlighter'); }} />
          <h3 className="session-pop-title">Shape fill</h3>
          <Button onClick={() => {
            board().setShapeFill(null);
            for (const item of board().objects.filter((item) => selection.includes(item.id) && item.kind === 'shape'))
              updateObjectWithHistory(rt.boardStore, item.id, { fill: null }, rt.send);
          }}>No fill</Button>
          <Swatches colours={penColours.slice(1)} labels={copy.colours.slice(1)} value={shapeFill ?? undefined} onChange={(color) => {
            board().setShapeFill(color);
            for (const item of board().objects.filter((item) => selection.includes(item.id) && item.kind === 'shape'))
              updateObjectWithHistory(rt.boardStore, item.id, { fill: color }, rt.send);
          }} />
          <label className="session-pop-row">{copy.penSize}<output>{penWidth}</output></label>
          <ToggleRow label="Snap shapes" checked={snapShapes} onChange={() => board().setSnapShapes(!snapShapes)} />
          <input aria-label={copy.penSize} className="session-range" type="range" min="1" max="24" value={penWidth}
            onChange={(event) => board().setPenWidthPx(event.target.valueAsNumber)} />
          <label className="session-pop-row">{copy.eraserSize}<output>{eraserSize}</output></label>
          <input aria-label={copy.eraserSize} className="session-range" type="range" min="12" max="100" value={eraserSize}
            onChange={(event) => board().setEraserSizePx(event.target.valueAsNumber)} />
        </Group>
        <IconButton label={copy.undo} title={shortcutLabel('undo')} data-testid="undo-btn" disabled={undoCount === 0} onClick={() => performUndo(rt.boardStore, rt.send)}><Undo2 aria-hidden /></IconButton>
        <IconButton label={copy.redo} title={shortcutLabel('redo')} data-testid="redo-btn" disabled={redoCount === 0} onClick={() => performRedo(rt.boardStore, rt.send)}><Redo2 aria-hidden /></IconButton>
        <span className="dock-separator" aria-hidden />
        <Group label={copy.access} icon={<UserRound aria-hidden />} testId="learner-access-popover">
          {permissionKeys.map((key) => <ToggleRow key={key} label={copy.permissions[key]} checked={access[key]} onChange={() => togglePermission(key)} testId={`toggle-learner-${key}`} />)}
        </Group>
        <Group label={copy.engage} icon={<Sparkles aria-hidden />} testId="engage-popover">
          <h3 className="session-pop-title">{copy.floating}</h3>
          <div className="session-reaction-grid">
            {stickers.map((Icon, index) => <IconButton key={stickerTypes[index]} label={copy.stickers[index]!}
              onClick={() => publish(rt, 'sticker', { type: stickerTypes[index], count: 8, waveId: crypto.randomUUID() })}><Icon aria-hidden /></IconButton>)}
          </div>
          <h3 className="session-pop-title">{copy.praise}</h3>
          <div className="session-praise-grid">
            {praiseTypes.map((type, index) => <Button key={type} onClick={() => publish(rt, 'reaction', { type })}>{copy.praiseMessages[index]}</Button>)}
          </div>
        </Group>
        <Group label={copy.activities} icon={<LayoutGrid aria-hidden />} testId="activities-popover">
          <ToggleRow label={copy.stopwatch} checked={Boolean(stopwatch && stopwatch.open !== false)} onChange={() => {
            const open = !stopwatch || stopwatch.open === false;
            const elapsed = typeof stopwatch?.elapsedMs === 'number' ? stopwatch.elapsedMs : 0;
            const delta = typeof stopwatch?.startedAt === 'number' ? Date.now() - stopwatch.startedAt : 0;
            publish(rt, 'stopwatch', { open, isRunning: false, elapsedMs: open ? elapsed : elapsed + Math.max(0, delta), startedAt: null });
          }} />
          <ToggleRow label={copy.music} checked={musicPlaying} onChange={() => musicPlaying ? publish(rt, 'music', { action: 'stop', track, volume }) : setMusic(track, volume)} />
          <label className="session-pop-row">{copy.track}<select value={track} onChange={(event) => {
            if (musicPlaying) setMusic(event.target.value, volume);
            else publish(rt, 'music', { action: 'stop', track: event.target.value, volume });
          }}>{copy.tracks.map((name, index) => <option key={name} value={String(index + 1)}>{name}</option>)}</select></label>
          <label className="session-pop-row">{copy.volume}<input type="range" min="0" max="1" step="0.05" value={volume}
            onChange={(event) => {
              if (musicPlaying) setMusic(track, event.target.valueAsNumber);
              else publish(rt, 'music', { action: 'stop', track, volume: event.target.valueAsNumber });
            }} /></label>
          <ToggleRow label={copy.calculator} checked={calculator?.isOpen === true} onChange={() => publish(rt, 'calculator', {
            ...calculator, isOpen: calculator?.isOpen !== true, display: calculator?.display ?? '0', allowed: false,
          })} />
        </Group>
        <Group label={copy.bucket} icon={<Package aria-hidden />} testId="bucket-popover">
          <Button variant="primary" className="w-full" data-testid="add-bucket" onClick={() => addBucket(bucketColor)}>{copy.addBucket}</Button>
          <h3 className="session-pop-title">{copy.bucketColour}</h3>
          <Swatches colours={bucketColours} labels={copy.bucketColours} value={selectedBucket?.kind === 'bucket' ? selectedBucket.color : bucketColor}
            onChange={(color) => {
              setBucketColor(color);
              if (selectedBucket) sendObjectUpdate(rt.boardStore, selectedBucket.id, { color }, rt.send);
            }} />
        </Group>
        <Group label={copy.clear} icon={<Trash2 aria-hidden />} testId="clear-popover">
          <div className="session-pop-stack">
            <Button onClick={() => sendClearBoard(rt.boardStore, 'strokes', rt.send)}>{copy.eraseStrokes}</Button>
            <Button disabled={!selection.length} onClick={() => removeSelection(rt)}>{copy.removeSelected}</Button>
            <Button onClick={() => setClearOpen(true)}>{copy.clearAll}</Button>
          </div>
        </Group>
      </div>
    </div>
    <Dialog open={clearOpen} onOpenChange={setClearOpen} title={copy.confirmClear} description={copy.clearDescription}>
      <div className="session-dialog-actions">
        <Button onClick={() => setClearOpen(false)}>{copy.cancel}</Button>
        <Button variant="primary" onClick={() => { sendClearBoard(rt.boardStore, 'all', rt.send); setClearOpen(false); }}>{copy.clearAll}</Button>
      </div>
    </Dialog>
  </>;
}
