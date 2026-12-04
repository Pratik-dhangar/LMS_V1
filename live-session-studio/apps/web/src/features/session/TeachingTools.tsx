import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { ArrowUpRight, Circle, Highlighter, Keyboard, Pointer, Shapes, Square, Smile } from 'lucide-react';
import { Button, Dialog, IconButton, Popover } from '../../ui/primitives';
import type { BoardTool } from '../board/boardStore';
import type { SessionRuntime } from './RoomPages';
import { publish } from './TrainerBoardControls';
import { useToast } from '../../ui/Toast';

export const teachingToolLabels = {
  laser: 'Laser pointer (L)', highlighter: 'Highlighter (M)', rectangle: 'Rectangle (R)', ellipse: 'Ellipse (O)', arrow: 'Arrow (A)',
} as const;
const icons = { laser: Pointer, highlighter: Highlighter, rectangle: Square, ellipse: Circle, arrow: ArrowUpRight };
const signals = { done: "I'm done", help: 'I need help', happy: 'Feeling good', unsure: 'Feeling unsure' };

export function TeachingTools({ rt, trainer }: { rt: SessionRuntime; trainer: boolean }) {
  const tool = useStore(rt.boardStore, (state) => state.tool);
  const [help, setHelp] = useState(false);
  const [signal, setSignal] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== '?' || event.ctrlKey || event.metaKey || (event.target as Element)?.closest('input,textarea,select,[contenteditable],[role="dialog"]')) return;
      event.preventDefault();
      setHelp((open) => !open);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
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
          return <Button key={kind} title={teachingToolLabels[kind]} aria-pressed={tool === kind}
            onClick={() => rt.boardStore.getState().setTool(kind as BoardTool)}><Icon aria-hidden />{teachingToolLabels[kind]}</Button>;
        })}
      </div>
      <p>Hold Shift for squares, circles, and arrows snapped to 15°.</p>
    </Popover> : <>
      <IconButton label="Laser pointer" aria-pressed={tool === 'laser'}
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
    <IconButton label="Keyboard shortcuts (?)" onClick={() => setHelp(true)}><Keyboard aria-hidden /></IconButton>
    <Dialog open={help} onOpenChange={setHelp} title="Keyboard shortcuts" description="Press ? to open this guide.">
      <dl className="teaching-shortcuts">
        {(trainer ? [
          ['P', 'Pen'], ['E', 'Eraser'], ['V', 'Select'], ['H / Space', 'Pan'],
          ['L', 'Laser pointer'], ['M', 'Highlighter'], ['R / O / A', 'Rectangle / Ellipse / Arrow'],
          ['Shift + drag', 'Constrain shape / snap arrow angle'], ['Ctrl/⌘ + Z', 'Undo'],
          ['Ctrl/⌘ + Shift + Z', 'Redo'], ['Delete', 'Remove selection'],
        ] : [['Two fingers', 'Pan and zoom when allowed'], ['Ctrl + scroll', 'Zoom when allowed']]).map(([key, label]) =>
          <div key={key}><dt><kbd>{key}</kbd></dt><dd>{label}</dd></div>)}
      </dl>
      <Button onClick={() => setHelp(false)}>Close shortcuts</Button>
    </Dialog>
  </>;
}
