import { useEffect, useState, type CSSProperties, type ComponentProps } from 'react';
import { X } from 'lucide-react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import type { BoardObject } from '@live-session-studio/protocol';
import { Button, Dialog, IconButton, Popover as StudioPopover, Toggle } from '../../../ui/primitives';
import { Icon } from '../../../ui/icons';
import {
  sendClearBoard,
  sendObjectDelete,
  sendObjectUpdate,
  updateObjectWithHistory,
} from '../boardActions';
import type { BoardState } from '../boardStore';
import type { SendRelayFn } from '../viewSync';
import {
  resolveOptionsForState,
  type OptionControlId,
} from './registry';
import {
  syncToolSettingsToBoard,
  type ArrowHead,
  type TextAlign,
  type ToolSettingsState,
} from './toolSettingsStore';
import './optionsBar.css';

export const INK_COLOURS = ['ink', '#2563eb', '#16a34a', '#dc2626', '#d97706', '#9333ea'] as const;
export const INK_LABELS = ['Ink', 'Blue', 'Green', 'Red', 'Amber', 'Purple'] as const;
export const HIGHLIGHTER_COLOURS = ['#facc15', '#4ade80', '#f472b6', '#60a5fa'] as const;
export const HIGHLIGHTER_LABELS = ['Yellow highlighter', 'Green highlighter', 'Pink highlighter', 'Blue highlighter'] as const;
export const LASER_COLOURS = ['#ef4444', '#3b82f6', '#22c55e'] as const;
export const LASER_LABELS = ['Red laser', 'Blue laser', 'Green laser'] as const;
export const BUCKET_COLOURS = ['#7a5c3f', '#2563eb', '#16a34a', '#dc2626', '#d97706', '#9333ea'] as const;
export const BUCKET_LABELS = ['Brown', 'Blue', 'Green', 'Red', 'Amber', 'Purple'] as const;

const SIZE_PRESETS = [
  ['S', 2, 16],
  ['M', 4, 32],
  ['L', 8, 56],
  ['XL', 14, 88],
] as const;

const TEXT_SIZE_PRESETS = [
  ['S', 24],
  ['M', 36],
  ['L', 56],
  ['XL', 84],
] as const;

function resolveStrokeColor(c: string): string {
  return c === 'ink' ? '#334155' : c;
}

function SwatchGrid({
  colours,
  labels,
  value,
  onChange,
}: {
  colours: readonly string[];
  labels: readonly string[];
  value: string | null | undefined;
  onChange: (colour: string) => void;
}) {
  return (
    <div className="options-swatches">
      {colours.map((colour, index) => (
        <button
          key={colour}
          type="button"
          className="options-swatch"
          aria-label={labels[index] ?? colour}
          aria-pressed={value === colour}
          style={{ '--swatch': colour === 'ink' ? 'var(--studio-ink)' : colour } as CSSProperties}
          onClick={() => onChange(colour)}
        />
      ))}
    </div>
  );
}

export interface OptionsBarProps {
  boardStore: StoreApi<BoardState>;
  settingsStore: StoreApi<ToolSettingsState>;
  send?: SendRelayFn;
  variant?: 'bar' | 'flyout';
  flyoutTop?: number;
}

function Popover(props: ComponentProps<typeof StudioPopover>) {
  return <StudioPopover {...props} contentClassName="options-tray-popover" />;
}

export function OptionsBar(props: OptionsBarProps) {
  const open = useStore(props.boardStore, (s) => s.toolOptionsOpen);
  return open ? <OpenOptionsBar {...props} /> : null;
}

function OpenOptionsBar({
  boardStore,
  settingsStore,
  send,
  variant = 'bar',
  flyoutTop,
}: OptionsBarProps) {
  const tool = useStore(boardStore, (s) => s.tool);
  const role = useStore(boardStore, (s) => s.role);
  const selectedIds = useStore(boardStore, (s) => s.selectedIds);
  const objects = useStore(boardStore, (s) => s.objects);
  const scale = useStore(boardStore, (s) => s.camera.scale);
  const settings = useStore(settingsStore);
  const [confirmClear, setConfirmClear] = useState<'strokes' | 'all' | null>(null);
  const [colourOpen, setColourOpen] = useState(false);
  const [fillOpen, setFillOpen] = useState(false);

  const selectedObjects: BoardObject[] = objects.filter((o) => selectedIds.includes(o.id));
  const { options, overflow } = resolveOptionsForState(tool, selectedObjects, role);
  const hasOptions = options.length > 0 || overflow.length > 0;

  useEffect(() => {
    if (!hasOptions) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Element &&
          event.target.closest('[data-board-tool-options], [data-rail-item], .options-tray-popover, .options-tray-confirmation')) return;
      boardStore.getState().setToolOptionsOpen(false);
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [boardStore, hasOptions]);
  if (!hasOptions) return null;

  const hasSelection = selectedObjects.length > 0;
  const isTrainer = role === 'trainer';

  const applyToSelected = (patchFn: (obj: BoardObject) => Record<string, unknown> | null) => {
    if (!send || !isTrainer) return;
    for (const obj of selectedObjects) {
      const patch = patchFn(obj);
      if (patch) updateObjectWithHistory(boardStore, obj.id, patch, send);
    }
  };

  const getActiveColour = (): string => {
    if (hasSelection) {
      const first = selectedObjects[0]!;
      if (first.kind === 'shape' || first.kind === 'arrow') return first.stroke;
      if (first.kind === 'text') return first.color ?? 'ink';
      if (first.kind === 'bucket') return first.color;
    }
    if (tool === 'pen') return settings.pen.color;
    if (tool === 'highlighter') return settings.highlighter.color;
    if (tool === 'laser') return settings.laser.color;
    if (tool === 'rectangle' || tool === 'ellipse' || tool === 'triangle') return settings.shape.stroke;
    if (tool === 'arrow' || tool === 'line') return settings.arrow.stroke;
    if (tool === 'text') return settings.text.color;
    return settings.pen.color;
  };

  const setActiveColour = (colour: string) => {
    if (hasSelection) {
      applyToSelected((obj) => {
        if (obj.kind === 'shape' || obj.kind === 'arrow') return { stroke: resolveStrokeColor(colour) };
        if (obj.kind === 'text') return { color: colour === 'ink' ? undefined : colour };
        if (obj.kind === 'bucket') return { color: colour };
        return null;
      });
      return;
    }
    if (tool === 'pen') settingsStore.getState().updatePen({ color: colour });
    else if (tool === 'highlighter') settingsStore.getState().updateHighlighter({ color: colour });
    else if (tool === 'laser') settingsStore.getState().updateLaser({ color: colour });
    else if (tool === 'rectangle' || tool === 'ellipse' || tool === 'triangle') {
      settingsStore.getState().updateShape({ stroke: colour });
    } else if (tool === 'arrow' || tool === 'line') {
      settingsStore.getState().updateArrow({ stroke: colour });
    } else if (tool === 'text') {
      settingsStore.getState().updateText({ color: colour });
    }
    syncToolSettingsToBoard(tool, settingsStore.getState(), boardStore);
  };

  const getActiveWidth = (): number => {
    if (hasSelection) {
      const first = selectedObjects[0]!;
      if (first.kind === 'shape' || first.kind === 'arrow') return Math.round(first.strokeWidth * scale);
    }
    if (tool === 'eraser') return settings.eraser.widthPx;
    if (tool === 'highlighter') return settings.highlighter.widthPx;
    if (tool === 'rectangle' || tool === 'ellipse' || tool === 'triangle') return settings.shape.widthPx;
    if (tool === 'arrow' || tool === 'line') return settings.arrow.widthPx;
    return settings.pen.widthPx;
  };

  const setActiveWidth = (px: number) => {
    if (hasSelection) {
      const worldWidth = px / Math.max(0.1, scale);
      applyToSelected((obj) => (obj.kind === 'shape' || obj.kind === 'arrow' ? { strokeWidth: worldWidth } : null));
      return;
    }
    if (tool === 'eraser') settingsStore.getState().updateEraser({ widthPx: px });
    else if (tool === 'highlighter') settingsStore.getState().updateHighlighter({ widthPx: px });
    else if (tool === 'rectangle' || tool === 'ellipse' || tool === 'triangle') {
      settingsStore.getState().updateShape({ widthPx: px });
    } else if (tool === 'arrow' || tool === 'line') {
      settingsStore.getState().updateArrow({ widthPx: px });
    } else {
      settingsStore.getState().updatePen({ widthPx: px });
    }
    syncToolSettingsToBoard(tool, settingsStore.getState(), boardStore);
  };

  const renderControl = (id: OptionControlId) => {
    switch (id) {
      case 'colour':
      case 'highlighterColour':
      case 'laserColour': {
        const colours =
          id === 'highlighterColour' ? HIGHLIGHTER_COLOURS : id === 'laserColour' ? LASER_COLOURS : INK_COLOURS;
        const labels =
          id === 'highlighterColour' ? HIGHLIGHTER_LABELS : id === 'laserColour' ? LASER_LABELS : INK_LABELS;
        const active = getActiveColour();
        return (
          <Popover
            key={id}
            label="Colour"
            side="top"
            open={colourOpen}
            onOpenChange={setColourOpen}
            trigger={
              <Button
                className="options-colour-btn"
                data-testid="opt-colour"
                aria-label="Colour"
                title="Colour"
              >
                <span
                  className="options-colour-dot"
                  style={{ background: active === 'ink' ? 'var(--studio-ink)' : active }}
                />
                <Icon.ChevronDown width={14} height={14} aria-hidden />
              </Button>
            }
          >
            <SwatchGrid
              colours={colours}
              labels={labels}
              value={active}
              onChange={(c) => {
                setActiveColour(c);
                setColourOpen(false);
              }}
            />
          </Popover>
        );
      }

      case 'sizeDots': {
        const activePx = getActiveWidth();
        const isEraser = tool === 'eraser' && !hasSelection;
        return (
          <div key={id} className="options-size-dots" role="group" aria-label="Size" data-testid="opt-size-dots">
            {SIZE_PRESETS.map(([name, penPx, eraserPx]) => {
              const targetPx = isEraser ? eraserPx : penPx;
              const isSelected = Math.abs(activePx - targetPx) <= (isEraser ? 10 : 1.5);
              return (
                <button
                  key={name}
                  type="button"
                  className="options-size-dot-btn"
                  data-testid={`opt-size-${name}`}
                  aria-label={`Size ${name}`}
                  aria-pressed={isSelected}
                  onClick={() => setActiveWidth(targetPx)}
                >
                  <span
                    className="options-size-dot"
                    style={{ width: `${6 + penPx}px`, height: `${6 + penPx}px` }}
                  />
                </button>
              );
            })}
          </div>
        );
      }

      case 'fill': {
        const activeFill = hasSelection
          ? (selectedObjects[0]?.kind === 'shape' ? selectedObjects[0].fill : null)
          : settings.shape.fill;
        return (
          <Popover
            key={id}
            label="Fill"
            side="top"
            open={fillOpen}
            onOpenChange={setFillOpen}
            trigger={
              <Button className="options-colour-btn" data-testid="opt-fill" aria-label="Fill" title="Fill">
                <span
                  className="options-colour-dot"
                  style={{
                    background: activeFill ?? 'transparent',
                    borderStyle: activeFill ? 'solid' : 'dashed',
                  }}
                />
                <Icon.ChevronDown width={14} height={14} aria-hidden />
              </Button>
            }
          >
            <div className="options-fill-pop">
              <Button
                onClick={() => {
                  if (hasSelection) {
                    applyToSelected((obj) => (obj.kind === 'shape' ? { fill: null } : null));
                  } else {
                    settingsStore.getState().updateShape({ fill: null });
                    syncToolSettingsToBoard(tool, settingsStore.getState(), boardStore);
                  }
                  setFillOpen(false);
                }}
              >
                No fill
              </Button>
              <SwatchGrid
                colours={INK_COLOURS.slice(1)}
                labels={INK_LABELS.slice(1)}
                value={activeFill}
                onChange={(colour) => {
                  if (hasSelection) {
                    applyToSelected((obj) => (obj.kind === 'shape' ? { fill: colour } : null));
                  } else {
                    settingsStore.getState().updateShape({ fill: colour });
                    syncToolSettingsToBoard(tool, settingsStore.getState(), boardStore);
                  }
                  setFillOpen(false);
                }}
              />
            </div>
          </Popover>
        );
      }

      case 'shapeType': {
        const items: Array<{ id: 'rectangle' | 'ellipse' | 'triangle'; label: string; Comp: typeof Icon.Rect }> = [
          { id: 'rectangle', label: 'Rectangle', Comp: Icon.Rect },
          { id: 'ellipse', label: 'Ellipse', Comp: Icon.Ellipse },
          { id: 'triangle', label: 'Triangle', Comp: Icon.Triangle },
        ];
        return (
          <div key={id} className="options-segmented" role="group" aria-label="Shape type" data-testid="opt-shape-type">
            {items.map(({ id: sId, label, Comp }) => (
              <IconButton
                key={sId}
                label={label}
                className="tool-btn"
                data-tool-active={tool === sId ? 'true' : undefined}
                aria-pressed={tool === sId}
                onClick={() => {
                  settingsStore.getState().updateShape({ lastShape: sId });
                  boardStore.getState().setTool(sId);
                  syncToolSettingsToBoard(sId, settingsStore.getState(), boardStore);
                }}
              >
                <Comp aria-hidden />
              </IconButton>
            ))}
          </div>
        );
      }

      case 'arrowType': {
        return (
          <div key={id} className="options-segmented" role="group" aria-label="Line type" data-testid="opt-arrow-type">
            <IconButton
              label="Arrow"
              className="tool-btn"
              data-tool-active={tool === 'arrow' ? 'true' : undefined}
              aria-pressed={tool === 'arrow'}
              onClick={() => {
                settingsStore.getState().updateArrow({ lastArrow: 'arrow' });
                boardStore.getState().setTool('arrow');
                syncToolSettingsToBoard('arrow', settingsStore.getState(), boardStore);
              }}
            >
              <Icon.Arrow aria-hidden />
            </IconButton>
            <IconButton
              label="Line"
              className="tool-btn"
              data-tool-active={tool === 'line' ? 'true' : undefined}
              aria-pressed={tool === 'line'}
              onClick={() => {
                settingsStore.getState().updateArrow({ lastArrow: 'line' });
                boardStore.getState().setTool('line');
                syncToolSettingsToBoard('line', settingsStore.getState(), boardStore);
              }}
            >
              <Icon.Line aria-hidden />
            </IconButton>
          </div>
        );
      }

      case 'arrowHead': {
        const activeHead: ArrowHead = hasSelection
          ? (selectedObjects[0]?.kind === 'arrow' ? selectedObjects[0].head : 'end')
          : tool === 'line'
            ? 'none'
            : settings.arrow.head;
        const heads: Array<{ id: ArrowHead; label: string; text: string }> = [
          { id: 'end', label: 'Single head', text: '→' },
          { id: 'both', label: 'Double head', text: '↔' },
          { id: 'none', label: 'No head', text: '—' },
        ];
        return (
          <div key={id} className="options-segmented" role="group" aria-label="Arrow head" data-testid="opt-arrow-head">
            {heads.map((h) => (
              <IconButton
                key={h.id}
                label={h.label}
                aria-pressed={activeHead === h.id}
                onClick={() => {
                  if (hasSelection) {
                    applyToSelected((obj) => (obj.kind === 'arrow' ? { head: h.id } : null));
                  } else {
                    settingsStore.getState().updateArrow({ head: h.id });
                    syncToolSettingsToBoard(tool, settingsStore.getState(), boardStore);
                  }
                }}
              >
                <span aria-hidden style={{ fontSize: '14px', fontWeight: 700 }}>{h.text}</span>
              </IconButton>
            ))}
          </div>
        );
      }

      case 'textSize': {
        const firstText = selectedObjects[0]?.kind === 'text' ? selectedObjects[0] : null;
        const activeSizePx = firstText ? Math.round((firstText.fontSize ?? 24) * scale) : settings.text.fontSize;
        return (
          <div key={id} className="options-segmented" role="group" aria-label="Text size" data-testid="opt-text-size">
            {TEXT_SIZE_PRESETS.map(([label, px]) => (
              <Button
                key={label}
                aria-label={`Text size ${label}`}
                aria-pressed={Math.abs(activeSizePx - px) <= 4}
                onClick={() => {
                  settingsStore.getState().updateText({ fontSize: px });
                  const fontSize = px / Math.max(0.1, scale);
                  if (hasSelection) {
                    applyToSelected((obj) => (obj.kind === 'text' ? { fontSize } : null));
                  } else {
                    boardStore.getState().setTextFontSize(px);
                    const draft = boardStore.getState().pendingTextDraft;
                    if (draft) boardStore.getState().setPendingTextDraft({ ...draft, fontSize });
                  }
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        );
      }

      case 'bold': {
        const firstText = selectedObjects[0]?.kind === 'text' ? selectedObjects[0] : null;
        const activeBold = firstText ? Boolean(firstText.bold) : settings.text.bold;
        return (
          <IconButton
            key={id}
            label="Bold"
            data-testid="opt-bold"
            aria-pressed={activeBold}
            onClick={() => {
              const next = !activeBold;
              settingsStore.getState().updateText({ bold: next });
              if (hasSelection) {
                applyToSelected((obj) => (obj.kind === 'text' ? { bold: next } : null));
              } else {
                boardStore.getState().setTextBold(next);
                const draft = boardStore.getState().pendingTextDraft;
                if (draft) boardStore.getState().setPendingTextDraft({ ...draft, bold: next });
              }
            }}
          >
            <Icon.Bold aria-hidden />
          </IconButton>
        );
      }

      case 'align': {
        const firstText = selectedObjects[0]?.kind === 'text' ? selectedObjects[0] : null;
        const activeAlign: TextAlign = firstText ? (firstText.align ?? 'left') : settings.text.align;
        const items: Array<{ id: TextAlign; label: string; Comp: typeof Icon.AlignLeft }> = [
          { id: 'left', label: 'Align left', Comp: Icon.AlignLeft },
          { id: 'center', label: 'Align center', Comp: Icon.AlignCenter },
          { id: 'right', label: 'Align right', Comp: Icon.AlignRight },
        ];
        return (
          <div key={id} className="options-segmented" role="group" aria-label="Text alignment" data-testid="opt-align">
            {items.map(({ id: alignId, label, Comp }) => (
              <IconButton
                key={alignId}
                label={label}
                data-testid={`opt-align-${alignId}`}
                aria-pressed={activeAlign === alignId}
                onClick={() => {
                  settingsStore.getState().updateText({ align: alignId });
                  if (hasSelection) {
                    applyToSelected((obj) => (obj.kind === 'text' ? { align: alignId } : null));
                  } else {
                    boardStore.getState().setTextAlign(alignId);
                    const draft = boardStore.getState().pendingTextDraft;
                    if (draft) boardStore.getState().setPendingTextDraft({ ...draft, align: alignId });
                  }
                }}
              >
                <Comp aria-hidden />
              </IconButton>
            ))}
          </div>
        );
      }

      case 'bringToFront':
        return (
          <IconButton
            key={id}
            label="Bring to front"
            data-testid="opt-bring-front"
            onClick={() => {
              const maxZ = objects.reduce((m, o) => Math.max(m, o.z), 0);
              applyToSelected(() => ({ z: maxZ + 1 }));
            }}
          >
            <Icon.BringToFront aria-hidden />
          </IconButton>
        );

      case 'sendToBack':
        return (
          <IconButton
            key={id}
            label="Send to back"
            data-testid="opt-send-back"
            onClick={() => {
              const minZ = objects.reduce((m, o) => Math.min(m, o.z), 0);
              applyToSelected(() => ({ z: minZ - 1 }));
            }}
          >
            <Icon.SendToBack aria-hidden />
          </IconButton>
        );

      case 'deleteObj':
        return (
          <IconButton
            key={id}
            label="Delete selected"
            data-testid="opt-delete"
            onClick={() => {
              if (!send || !isTrainer) return;
              for (const obj of selectedObjects) {
                sendObjectDelete(boardStore, obj.id, send);
              }
            }}
          >
            <Icon.Trash aria-hidden />
          </IconButton>
        );

      case 'bucketColour': {
        const firstBucket = selectedObjects[0]?.kind === 'bucket' ? selectedObjects[0] : null;
        return (
          <SwatchGrid
            key={id}
            colours={BUCKET_COLOURS}
            labels={BUCKET_LABELS}
            value={firstBucket?.color}
            onChange={(colour) => {
              if (!send || !isTrainer) return;
              for (const obj of selectedObjects) {
                if (obj.kind === 'bucket') sendObjectUpdate(boardStore, obj.id, { color: colour }, send);
              }
            }}
          />
        );
      }

      case 'bucketRename':
        return (
          <IconButton
            key={id}
            label="Rename bucket"
            data-testid="opt-bucket-rename"
            onClick={() => {
              const firstBucket = selectedObjects.find((o) => o.kind === 'bucket');
              if (firstBucket) boardStore.getState().setRenamingBucketId(firstBucket.id);
            }}
          >
            <Icon.Rename aria-hidden />
          </IconButton>
        );

      default:
        return null;
    }
  };

  const renderOverflowControl = (id: OptionControlId) => {
    switch (id) {
      case 'widthSlider': {
        const isEraser = tool === 'eraser' && !hasSelection;
        const val = getActiveWidth();
        return (
          <label key={id} className="options-overflow-row" data-testid="opt-width-slider">
            <span>{isEraser ? 'Eraser size' : 'Stroke width'}</span>
            <input
              type="range"
              aria-label={isEraser ? 'Eraser size' : 'Stroke width'}
              min={isEraser ? 12 : 1}
              max={isEraser ? 100 : 24}
              value={val}
              onChange={(e) => setActiveWidth(e.target.valueAsNumber)}
            />
          </label>
        );
      }
      case 'snapShapes':
        return (
          <div key={id} className="options-overflow-row">
            <span>Snap shapes</span>
            <Toggle
              label="Snap shapes"
              data-testid="opt-snap-shapes"
              checked={settings.pen.snapShapes}
              onCheckedChange={(checked) => {
                settingsStore.getState().updatePen({ snapShapes: checked });
                syncToolSettingsToBoard(tool, settingsStore.getState(), boardStore);
              }}
            />
          </div>
        );
      case 'clearStrokes':
        return (
          <Button
            key={id}
            data-testid="opt-clear-strokes"
            onClick={() => setConfirmClear('strokes')}
          >
            <Icon.Eraser width={16} height={16} aria-hidden />
            Clear strokes
          </Button>
        );
      case 'clearAll':
        return (
          <Button
            key={id}
            data-testid="opt-clear-all"
            onClick={() => setConfirmClear('all')}
          >
            <Icon.Trash width={16} height={16} aria-hidden />
            Clear everything
          </Button>
        );
      default:
        return null;
    }
  };

  return (
    <>
      <div
        className={`options-bar ${variant === 'flyout' ? 'options-bar-flyout' : ''}`}
        data-testid="options-bar"
        data-board-tool-options=""
        role="toolbar"
        aria-label="Tool options"
        style={variant === 'flyout' && flyoutTop !== undefined ? { top: `${flyoutTop}px` } : undefined}
      >
        {options.map((opt) => renderControl(opt))}
        {overflow.length > 0 && (
          <Popover
            label="More options"
            side="top"
            trigger={
              <IconButton label="More options" data-testid="opt-overflow">
                <Icon.More aria-hidden />
              </IconButton>
            }
          >
            <div className="options-overflow-stack">{overflow.map((opt) => renderOverflowControl(opt))}</div>
          </Popover>
        )}
        <IconButton label="Close tool options" variant="ghost" onClick={() => boardStore.getState().setToolOptionsOpen(false)}>
          <X aria-hidden />
        </IconButton>
      </div>

      <Dialog
        contentClassName="options-tray-confirmation"
        open={confirmClear !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmClear(null);
        }}
        title={confirmClear === 'strokes' ? 'Clear all strokes?' : 'Clear the entire board?'}
        description={
          confirmClear === 'strokes'
            ? 'Removes all ink strokes from the board. Objects remain.'
            : 'Removes all strokes and objects for everyone.'
        }
      >
        <div className="session-dialog-actions">
          <Button onClick={() => setConfirmClear(null)}>Cancel</Button>
          <Button
            variant="primary"
            data-testid="confirm-clear-btn"
            onClick={() => {
              if (send && confirmClear) {
                sendClearBoard(boardStore, confirmClear, send);
              }
              setConfirmClear(null);
            }}
          >
            {confirmClear === 'strokes' ? 'Clear strokes' : 'Clear everything'}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
