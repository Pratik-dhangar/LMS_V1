import { useEffect, useRef, type CSSProperties } from 'react';
import { Frame, Minus, Plus } from 'lucide-react';
import { Button, IconButton } from '../../ui/primitives';
import { deleteBucketWithRelease, performRedo, performUndo, sendObjectDelete } from '../board/boardActions';
import { computeStrokeBounds, type BBox } from '../board/camera';
import type { BoardState, BoardTool } from '../board/boardStore';
import type { SessionRuntime } from './RoomPages';
import { trainerStrings as copy } from './trainerStrings';

export function publish(rt: SessionRuntime, topic: string, data: Record<string, unknown>) {
  const state = rt.boardStore.getState();
  state.setEphemeral(topic, data);
  rt.send(state.role, 'ephemeral', { topic, data });
}

export function removeSelection(rt: SessionRuntime) {
  const board = rt.boardStore.getState();
  for (const id of board.selectedIds) {
    const object = board.replica.getObject(id);
    if (object?.kind === 'bucket') deleteBucketWithRelease(rt.boardStore, object, rt.send);
    else sendObjectDelete(rt.boardStore, id, rt.send);
  }
}

const toolKeys: Record<string, BoardTool> = { p: 'pen', e: 'eraser', h: 'hand', v: 'select' };

export function useTrainerKeys(rt: SessionRuntime) {
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="dialog"]'))) return;
      const key = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        if (key === 'z' || key === 'y') {
          event.preventDefault();
          const redo = key === 'y' || event.shiftKey;
          (redo ? performRedo : performUndo)(rt.boardStore, rt.send);
        }
        return;
      }
      if (event.altKey) return;
      if (key === 'delete') {
        event.preventDefault();
        removeSelection(rt);
      } else if (toolKeys[key]) {
        rt.boardStore.getState().setTool(toolKeys[key]!);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [rt]);
}

function contentBounds(state: BoardState): BBox | undefined {
  let bounds: BBox | undefined;
  const include = (value: BBox) => {
    bounds = bounds ? {
      minX: Math.min(bounds.minX, value.minX), minY: Math.min(bounds.minY, value.minY),
      maxX: Math.max(bounds.maxX, value.maxX), maxY: Math.max(bounds.maxY, value.maxY),
    } : value;
  };
  for (const object of state.objects) {
    if (!object.bucketId) include({ minX: object.x, minY: object.y, maxX: object.x + object.w, maxY: object.y + object.h });
  }
  for (const stroke of state.strokes) include(stroke.bounds ?? computeStrokeBounds(stroke.pts, stroke.width));
  return bounds;
}

export function ZoomControls({ rt }: { rt: SessionRuntime }) {
  const readout = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const update = (state: BoardState) => {
      const label = `${Math.round(state.camera.scale * 100)}%`;
      if (readout.current && readout.current.textContent !== label) readout.current.textContent = label;
    };
    update(rt.boardStore.getState());
    return rt.boardStore.subscribe(update);
  }, [rt]);

  const updateView = (factor: number | 'reset' | 'fit') => {
    const state = rt.boardStore.getState();
    const { width, height } = state.viewport;
    rt.viewSync.notifyLocalGestureStart();
    if (factor === 'reset') state.zoomAt(width / 2, height / 2, 1 / state.camera.scale);
    else if (factor === 'fit') {
      const bounds = contentBounds(state);
      if (bounds) {
        const w = Math.max(1, bounds.maxX - bounds.minX);
        const h = Math.max(1, bounds.maxY - bounds.minY);
        const padding = Math.min(72, width / 4, height / 4);
        const scale = Math.min((width - padding * 2) / w, (height - padding * 2) / h);
        state.fitView({ cx: bounds.minX + w / 2, cy: bounds.minY + h / 2, w: width / scale, h: height / scale });
      } else state.resetView();
    } else state.zoomAt(width / 2, height / 2, factor);
    rt.viewSync.notifyLocalGestureEnd();
  };

  return (
    <div className="session-zoom" role="group" aria-label={copy.zoom}>
      <IconButton label={copy.zoomOut} onClick={() => updateView(1 / 1.25)}><Minus aria-hidden /></IconButton>
      <Button aria-label={copy.resetZoom} title={copy.resetZoom} onClick={() => updateView('reset')}><span ref={readout} /></Button>
      <IconButton label={copy.zoomIn} onClick={() => updateView(1.25)}><Plus aria-hidden /></IconButton>
      <IconButton label={copy.fit} onClick={() => updateView('fit')}><Frame aria-hidden /></IconButton>
    </div>
  );
}

export const penColours = ['ink', '#dc2626', '#db9d32', '#16a34a', '#2563eb', '#9333ea'] as const;

export function Swatches({ colours, labels, value, onChange }: {
  colours: readonly string[];
  labels: readonly string[];
  value: string | undefined;
  onChange: (next: string) => void;
}) {
  return <div className="session-swatches">
    {colours.map((colour, index) => <IconButton
      key={colour} label={labels[index]!} aria-pressed={colour === value} onClick={() => onChange(colour)}
      style={{ '--swatch': colour === 'ink' ? 'var(--studio-ink)' : colour } as CSSProperties}
      className="session-swatch"
    />)}
  </div>;
}
