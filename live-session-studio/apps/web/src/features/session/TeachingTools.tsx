import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { ArrowUpRight, Circle, Highlighter, Keyboard, Pointer, Shapes, Square, Smile, Triangle, Minus, Type } from 'lucide-react';
import { Button, Dialog, IconButton, Popover, Toggle } from '../../ui/primitives';
import type { BoardTool } from '../board/boardStore';
import type { SessionRuntime } from './RoomPages';
import { publish } from './TrainerBoardControls';
import { shortcuts, shortcutForEvent, shortcutLabel } from '../board/shortcuts';
import { useToast } from '../../ui/Toast';

const icons = { laser: Pointer, highlighter: Highlighter, rectangle: Square, ellipse: Circle, triangle: Triangle, arrow: ArrowUpRight, line: Minus, text: Type };
const signals = { done: "I'm done", help: 'I need help', happy: 'Feeling good', unsure: 'Feeling unsure' };

export function TeachingTools({ rt, trainer }: { rt: SessionRuntime; trainer: boolean }) {
  const tool = useStore(rt.boardStore, (state) => state.tool);
  const drawAllowed = useStore(rt.boardStore, (state) => state.toolAccess.draw);
  const showCursor = useStore(rt.boardStore, (state) => state.showPeerCursor);
  const [signal, setSignal] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => rt.transport.onMessage((msg) => {
    if (!trainer || msg.type !== 'ephemeral' || msg.payload.topic !== 'learner_signal') return;
    const { signal: value, displayName } = msg.payload.data;
    if (typeof value === 'string' && Object.hasOwn(signals, value)) {
      toast(`${typeof displayName === 'string' ? displayName : 'Learner'} · ${signals[value as keyof typeof signals]}`);
    }
  }), [rt, trainer, toast]);
  useEffect(() => {
    if (!signal) return;
    const timer = window.setTimeout(() => setSignal(null), 3000);
    return () => window.clearTimeout(timer);
  }, [signal]);
  return <>
    {trainer ? <Popover label="Teaching tools" side="top" trigger={<IconButton label="Teaching tools"><Shapes aria-hidden /></IconButton>}>
      <div className="teaching-tool-grid">
        {(Object.keys(icons) as (keyof typeof icons)[]).map((kind) => {
          const Icon = icons[kind];
          return <Button key={kind} title={shortcutLabel(kind)} aria-pressed={tool === kind}
            onClick={() => rt.boardStore.getState().setTool(kind as BoardTool)}><Icon aria-hidden />{shortcutLabel(kind)}</Button>;
        })}
      </div>
      <p>Hold Shift for equal sides and arrows snapped to 45°.</p>
      <label className="session-pop-row">Show learner's cursor<Toggle label="Show learner's cursor" checked={showCursor}
        onCheckedChange={(show) => rt.boardStore.getState().setShowPeerCursor(show)} /></label>
    </Popover> : <>
      <IconButton label="Laser pointer" title={shortcutLabel('laser')} disabled={!drawAllowed} aria-pressed={tool === 'laser'}
        onClick={() => rt.boardStore.getState().setTool(tool === 'laser' ? 'select' : 'laser')}><Pointer aria-hidden /></IconButton>
      <Popover label="Quick signals" side="top" trigger={<IconButton label="Quick signals"><Smile aria-hidden /></IconButton>}>
        <div className="teaching-tool-grid">
          {Object.entries(signals).map(([value, label]) => <Button key={value} onClick={() => {
            publish(rt, 'learner_signal', { signal: value });
            setSignal(label);
          }}>{label}</Button>)}
        </div>
        {signal && <p role="status">Sent · {signal}</p>}
      </Popover>
    </>}

  </>;
}

export function ShortcutHelp({ trainer }: { trainer: boolean }) {
  const [open, setOpen] = useState(false);
  const role = trainer ? 'trainer' : 'learner';
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || shortcutForEvent(event, role) !== 'help') return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [role]);
  return <>
    <IconButton label={shortcutLabel('help')} onClick={() => setOpen(true)}><Keyboard aria-hidden /></IconButton>
    <Dialog open={open} onOpenChange={setOpen} title="Keyboard shortcuts" description="Shortcuts are paused while typing.">
      {(['Tools', 'View', 'Edit'] as const).map((group) => <section key={group} aria-label={group}>
        <h3>{group}</h3>
        <dl className="teaching-shortcuts">{shortcuts.filter((item) => item.group === group && (item.roles as readonly string[]).includes(role)).map((item) =>
          <div key={item.id}><dt><kbd>{item.keys.join(' / ').replaceAll('mod', 'Ctrl/?')}</kbd></dt><dd>{item.label}</dd></div>)}
        </dl>
      </section>)}
      <Button onClick={() => setOpen(false)}>Close shortcuts</Button>
    </Dialog>
  </>;
}
