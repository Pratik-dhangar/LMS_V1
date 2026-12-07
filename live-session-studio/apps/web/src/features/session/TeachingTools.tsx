import { Fragment, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { ArrowUpRight, Circle, Highlighter, Keyboard, Pointer, Shapes, Square, Triangle, Minus, Type } from 'lucide-react';
import { Button, Dialog, IconButton, Popover, Toggle } from '../../ui/primitives';
import type { BoardTool } from '../board/boardStore';
import type { SessionRuntime } from './RoomPages';
import { formatKeys, shortcuts, shortcutForEvent, shortcutLabel } from '../board/shortcuts';
import { LearnerSignals } from './LearnerSignals';

const icons = { laser: Pointer, highlighter: Highlighter, rectangle: Square, ellipse: Circle, triangle: Triangle, arrow: ArrowUpRight, line: Minus, text: Type };
export function TeachingTools({ rt, trainer }: { rt: SessionRuntime; trainer: boolean }) {
  const tool = useStore(rt.boardStore, (state) => state.tool);
  const drawAllowed = useStore(rt.boardStore, (state) => state.toolAccess.draw);
  const showCursor = useStore(rt.boardStore, (state) => state.showPeerCursor);
  return <>
    {trainer ? <Popover label="Shapes" side="top" trigger={<IconButton label="Shapes"><Shapes aria-hidden /></IconButton>}>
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
      <LearnerSignals rt={rt} />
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
          <div key={item.id}>
            <dt className="teaching-shortcut-keys">
              {formatKeys(item.keys).map((chord, ci) => (
                <Fragment key={ci}>
                  {ci > 0 && <span className="teaching-shortcut-sep">/</span>}
                  {chord.map((k, ki) => (
                    <Fragment key={ki}>
                      {ki > 0 && <span className="teaching-shortcut-sep">+</span>}
                      <kbd>{k}</kbd>
                    </Fragment>
                  ))}
                </Fragment>
              ))}
            </dt>
            <dd>{item.label}</dd>
          </div>)}
        </dl>
      </section>)}
      <Button onClick={() => setOpen(false)}>Close shortcuts</Button>
    </Dialog>
  </>;
}
