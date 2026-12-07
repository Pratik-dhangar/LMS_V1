import { useEffect, useRef, type CSSProperties } from 'react';
import { useStore } from 'zustand';
import { Icon } from '../../ui/icons';
import { Button, IconButton, Popover } from '../../ui/primitives';
import { performRedo, performUndo, sendObjectDelete } from '../board/boardActions';
import { computeStrokeBounds, type BBox } from '../board/camera';
import type { BoardState, BoardTool } from '../board/boardStore';
import type { SessionRuntime } from './RoomPages';
import { trainerStrings as copy } from './trainerStrings';
import { computeBucketLayout } from '../board/bucketLayout';
import { shortcutForEvent, shortcutLabel } from '../board/shortcuts';
import { fit, toView, zoomAt } from '../board/camera';

export function publish(rt: SessionRuntime, topic: string, data: Record<string, unknown>) {
  const state = rt.boardStore.getState();
  state.setEphemeral(topic, data);
  rt.send(state.role, 'ephemeral', { topic, data });
}

export function removeSelection(rt: SessionRuntime) {
  const board = rt.boardStore.getState();
  const selected = new Set(board.selectedIds);
  for (const id of selected) {
    const bucketId = board.replica.getObject(id)?.bucketId;
    if (!bucketId || !selected.has(bucketId)) sendObjectDelete(rt.boardStore, id, rt.send);
  }
}

export function useTrainerKeys(rt: SessionRuntime) {
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="dialog"]'))) return;
      const board = rt.boardStore.getState();
      const action = shortcutForEvent(event, board.role);
      if (!action || action === 'help' || action === 'panHold') return;
      const drawing = ['pen', 'highlighter', 'laser'].includes(action);
      if (board.role === 'learner' && ((drawing && !board.toolAccess.draw) || (!drawing && !board.toolAccess.view))) return;
      event.preventDefault();
      if (action === 'undo') performUndo(rt.boardStore, rt.send);
      else if (action === 'redo') performRedo(rt.boardStore, rt.send);
      else if (action === 'delete') removeSelection(rt);
      else if (action === 'escape') { board.setTool('select'); board.setSelection([]); }
      else if (['fit', 'selection', 'reset', 'zoomIn', 'zoomOut'].includes(action)) {
        moveBoardView(rt, action === 'zoomIn' ? 1.25 : action === 'zoomOut' ? 1 / 1.25 : action as 'fit' | 'selection' | 'reset');
      } else if (action === 'text') {
        board.setTool('text');
      } else board.setTool(action as BoardTool);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [rt]);
}

export function contentBounds(state: BoardState, selected = false): BBox | undefined {
  let bounds: BBox | undefined;
  const include = (value: BBox) => {
    bounds = bounds ? {
      minX: Math.min(bounds.minX, value.minX), minY: Math.min(bounds.minY, value.minY),
      maxX: Math.max(bounds.maxX, value.maxX), maxY: Math.max(bounds.maxY, value.maxY),
    } : value;
  };
  for (const object of state.objects) {
    if ((!selected && !object.bucketId) || (selected && state.selectedIds.includes(object.id))) {
      const bucket = state.objects.find((item) => item.id === object.bucketId);
      const placement = bucket?.kind === 'bucket'
        ? computeBucketLayout(bucket, state.objects.filter((item) => item.bucketId === bucket.id)).placements.find((item) => item.id === object.id)
        : undefined;
      const { x, y, w, h } = placement ?? object;
      include({ minX: x, minY: y, maxX: x + w, maxY: y + h });
    }
  }
  if (!selected) for (const stroke of state.strokes) include(stroke.bounds ?? computeStrokeBounds(stroke.pts, stroke.width));
  return bounds;
}

export type ViewAction = number | 'reset' | 'fit' | 'selection' | '50' | '200' | 'match';

export function moveBoardView(rt: SessionRuntime, action: ViewAction) {
  const learnerView = rt.boardStore.getState().learnerView;
  if (action === 'match' && !learnerView) return;
  rt.boardStore.getState().setViewAspect(action === 'match' ? learnerView!.w / learnerView!.h : null);
  const state = rt.boardStore.getState();
  const { width, height } = state.viewport;
  const targetView = rt.viewSync.getProgrammaticView();
  const camera = targetView ? fit(targetView, width, height) : state.camera;
  let view = toView(camera, width, height);
  if (action === 'match') {
    if (!state.learnerView) return;
    view = state.learnerView;
  } else if (action === 'fit' || action === 'selection') {
    const bounds = contentBounds(state, action === 'selection');
    if (!bounds) {
      if (action === 'selection') { state.setToastMessage('Select an item to zoom to it.'); return; }
      view = { cx: 0, cy: 0, w: width, h: height };
    } else {
      const w = Math.max(1, bounds.maxX - bounds.minX);
      const h = Math.max(1, bounds.maxY - bounds.minY);
      const scale = Math.min(width * .88 / w, height * .88 / h);
      view = { cx: (bounds.minX + bounds.maxX) / 2, cy: (bounds.minY + bounds.maxY) / 2, w: width / scale, h: height / scale };
    }
  } else {
    const factor = typeof action === 'number' ? action : (action === '50' ? .5 : action === '200' ? 2 : 1) / camera.scale;
    view = toView(zoomAt(camera, width / 2, height / 2, factor), width, height);
  }
  rt.viewSync.animateToView(view);
}

export function UndoRedoBar({ rt }: { rt: SessionRuntime }) {
  const undoCount = useStore(rt.boardStore, (state) => state.undoCount);
  const redoCount = useStore(rt.boardStore, (state) => state.redoCount);
  return (
    <div className="session-undo-redo" role="group" aria-label="History">
      <IconButton
        label={copy.undo}
        tooltip={shortcutLabel('undo')}
        data-testid="undo-btn"
        disabled={undoCount === 0}
        onClick={() => performUndo(rt.boardStore, rt.send)}
      >
        <Icon.Undo aria-hidden />
      </IconButton>
      <IconButton
        label={copy.redo}
        tooltip={shortcutLabel('redo')}
        data-testid="redo-btn"
        disabled={redoCount === 0}
        onClick={() => performRedo(rt.boardStore, rt.send)}
      >
        <Icon.Redo aria-hidden />
      </IconButton>
    </div>
  );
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

  const updateView = (factor: ViewAction) => moveBoardView(rt, factor);
  const bringLearner = () => {
    const state = rt.boardStore.getState();
    rt.viewSync.animateToView(toView(state.camera, state.viewport.width, state.viewport.height), 0, true);
  };

  return (
    <div className="session-zoom" role="group" aria-label={copy.zoom}>
      <IconButton label={copy.zoomOut} tooltip={shortcutLabel('zoomOut')} onClick={() => updateView(1 / 1.25)}><Icon.ZoomOut aria-hidden /></IconButton>
      <Popover label="Zoom presets" side="top" trigger={<Button aria-label="Zoom presets"><span ref={readout} /></Button>}>
        <div className="teaching-tool-grid">
          <Button onClick={() => updateView('fit')}><Icon.FitAll width={16} height={16} aria-hidden />Fit all</Button>
          <Button onClick={() => updateView('selection')}><Icon.ZoomToSelection width={16} height={16} aria-hidden />Zoom to selection</Button>
          <Button aria-label={copy.resetZoom} onClick={() => updateView('reset')}>100%</Button>
          <Button onClick={() => updateView('50')}>50%</Button>
          <Button onClick={() => updateView('200')}>200%</Button>
          <Button onClick={() => updateView('match')}><Icon.MatchLearnerView width={16} height={16} aria-hidden />Match learner's view</Button>
          <Button onClick={bringLearner}><Icon.BringLearnerHere width={16} height={16} aria-hidden />Bring learner here</Button>
        </div>
      </Popover>
      <IconButton label={copy.zoomIn} tooltip={shortcutLabel('zoomIn')} onClick={() => updateView(1.25)}><Icon.ZoomIn aria-hidden /></IconButton>
      <IconButton label={copy.fit} tooltip={shortcutLabel('fit')} onClick={() => updateView('fit')}><Icon.FitAll aria-hidden /></IconButton>
      <IconButton label="Zoom to selection" tooltip={shortcutLabel('selection')} onClick={() => updateView('selection')}><Icon.ZoomToSelection aria-hidden /></IconButton>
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
