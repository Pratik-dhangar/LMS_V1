import { useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import { Button, IconButton, Popover, Toggle } from '../../../ui/primitives';
import { Icon, type IconName } from '../../../ui/icons';
import type { BoardState, BoardTool } from '../boardStore';
import {
  ARROW_TOOLS,
  SHAPE_TOOLS,
  TOOL_REGISTRY,
} from './registry';
import {
  syncToolSettingsToBoard,
  type ArrowToolId,
  type ShapeToolId,
  type ToolSettingsState,
} from './toolSettingsStore';
import './toolRail.css';

export interface ToolRailProps {
  boardStore: StoreApi<BoardState>;
  settingsStore: StoreApi<ToolSettingsState>;
  onOpenContent?: () => void;
  onAddBucket?: () => void;
}

export function ToolRail({
  boardStore,
  settingsStore,
  onOpenContent,
  onAddBucket,
}: ToolRailProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const role = useStore(boardStore, (s) => s.role);
  const tool = useStore(boardStore, (s) => s.tool);
  const access = useStore(boardStore, (s) => s.toolAccess);
  const settings = useStore(settingsStore);
  const [shapesOpen, setShapesOpen] = useState(false);
  const [arrowOpen, setArrowOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectTool = (next: BoardTool) => {
    boardStore.getState().setTool(next);
    syncToolSettingsToBoard(next, settingsStore.getState(), boardStore);
  };

  const startHold = (openFlyout: () => void) => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      openFlyout();
    }, 400);
  };

  const cancelHold = () => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  };

  const handleRailKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      railRef.current?.querySelectorAll<HTMLButtonElement>('button[data-rail-item="true"]') ?? [],
    );
    if (!buttons.length) return;
    const currentIdx = buttons.findIndex((b) => b === document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = (currentIdx + 1) % buttons.length;
      setFocusedIndex(next);
      buttons[next]?.focus();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = (currentIdx - 1 + buttons.length) % buttons.length;
      setFocusedIndex(prev);
      buttons[prev]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      setFocusedIndex(0);
      buttons[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = buttons.length - 1;
      setFocusedIndex(last);
      buttons[last]?.focus();
    }
  };

  let itemCounter = 0;
  const nextTabIndex = () => {
    const idx = itemCounter++;
    return idx === focusedIndex ? 0 : -1;
  };

  const renderToolBtn = (
    id: BoardTool,
    overrideLabel?: string,
    overrideTestId?: string,
  ) => {
    const def = TOOL_REGISTRY[id];
    const Comp = Icon[def.icon];
    const label = overrideLabel ?? def.label;
    const active = tool === id;
    return (
      <IconButton
        key={id}
        data-rail-item="true"
        tabIndex={nextTabIndex()}
        label={label}
        tooltip={`${label} (${def.shortcut})`}
        tooltipSide="right"
        className="tool-btn rail-tool-btn"
        data-tool-active={active ? 'true' : undefined}
        aria-pressed={active}
        data-testid={overrideTestId ?? `tool-${id}`}
        onClick={() => selectTool(id)}
      >
        <span className="rail-btn-inner">
          <Comp aria-hidden />
          {role === 'trainer' && settings.showShortcutHints && (
            <span className="rail-shortcut-hint" aria-hidden>
              {def.shortcut.replace('Shift+', '⇧')}
            </span>
          )}
        </span>
      </IconButton>
    );
  };

  if (role === 'learner') {
    const hasAny = access.select || access.view || access.draw;
    if (!hasAny) return null;
    return (
      <nav
        ref={railRef}
        className="tool-rail tool-rail-learner"
        aria-label="Board tools"
        data-testid="tool-rail"
        onKeyDown={handleRailKeyDown}
      >
        {access.select && renderToolBtn('select')}
        {access.view && renderToolBtn('hand')}
        {access.draw && renderToolBtn('pen')}
        {access.draw && renderToolBtn('highlighter')}
        {access.draw && renderToolBtn('laser', 'Laser pointer')}
      </nav>
    );
  }

  const lastShape: ShapeToolId = settings.shape.lastShape;
  const shapeActive = (SHAPE_TOOLS as readonly string[]).includes(tool);
  const ShapeIcon = Icon[TOOL_REGISTRY[lastShape].icon as IconName];

  const lastArrow: ArrowToolId = settings.arrow.lastArrow;
  const arrowActive = (ARROW_TOOLS as readonly string[]).includes(tool);
  const ArrowIcon = Icon[TOOL_REGISTRY[lastArrow].icon as IconName];

  return (
    <nav
      ref={railRef}
      className="tool-rail tool-rail-trainer"
      aria-label="Drawing tools"
      data-testid="tool-rail"
      onKeyDown={handleRailKeyDown}
    >
      <Popover
        label="Insert"
        side="right"
        open={insertOpen}
        onOpenChange={setInsertOpen}
        trigger={
          <IconButton
            data-rail-item="true"
            tabIndex={nextTabIndex()}
            label="Insert"
            tooltip="Insert"
            tooltipSide="right"
            className="rail-tool-btn"
            data-testid="tool-insert"
          >
            <Icon.Insert aria-hidden />
          </IconButton>
        }
      >
        <div className="rail-insert-menu">
          <Button
            onClick={() => {
              setInsertOpen(false);
              onOpenContent?.();
            }}
          >
            <Icon.Image width={16} height={16} aria-hidden />
            Upload image, PDF or video
          </Button>
          <Button
            onClick={() => {
              setInsertOpen(false);
              onOpenContent?.();
            }}
          >
            <Icon.Youtube width={16} height={16} aria-hidden />
            YouTube link
          </Button>
          <Button
            data-testid="add-bucket"
            onClick={() => {
              setInsertOpen(false);
              onAddBucket?.();
            }}
          >
            <Icon.Bucket width={16} height={16} aria-hidden />
            Bucket
          </Button>
          <Button
            onClick={() => {
              setInsertOpen(false);
              onOpenContent?.();
            }}
          >
            <Icon.Content width={16} height={16} aria-hidden />
            Open library
          </Button>
          <div className="session-pop-row">
            <span>Shortcut hints</span>
            <Toggle
              label="Show shortcut hints"
              checked={settings.showShortcutHints}
              onCheckedChange={(v) => settingsStore.getState().setShowShortcutHints(v)}
            />
          </div>
        </div>
      </Popover>

      <span className="rail-divider" aria-hidden />
      {renderToolBtn('select')}
      {renderToolBtn('hand')}

      <span className="rail-divider" aria-hidden />
      {renderToolBtn('pen')}
      {renderToolBtn('highlighter')}
      {renderToolBtn('eraser')}

      <span className="rail-divider" aria-hidden />
      <div className="rail-flyout-wrap">
        <Popover
          label="Shapes"
          side="right"
          open={shapesOpen}
          onOpenChange={(next) => {
            if (!next) setShapesOpen(false);
          }}
          trigger={
            <IconButton
              data-rail-item="true"
              tabIndex={nextTabIndex()}
              label="Shapes"
              tooltip={`Shapes (${TOOL_REGISTRY[lastShape].shortcut})`}
              tooltipSide="right"
              className="tool-btn rail-tool-btn"
              data-tool-active={shapeActive ? 'true' : undefined}
              aria-pressed={shapeActive}
              data-testid="tool-shapes"
              onPointerDown={() => startHold(() => setShapesOpen(true))}
              onPointerUp={cancelHold}
              onPointerLeave={cancelHold}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('[data-flyout-chevron]')) {
                  e.preventDefault();
                  setShapesOpen((o) => !o);
                  return;
                }
                e.preventDefault();
                selectTool(lastShape);
              }}
            >
              <span className="rail-btn-inner">
                <ShapeIcon aria-hidden />
                {settings.showShortcutHints && (
                  <span className="rail-shortcut-hint" aria-hidden>
                    {TOOL_REGISTRY[lastShape].shortcut}
                  </span>
                )}
              </span>
              <span className="rail-corner-chevron" data-flyout-chevron="shapes" aria-hidden>
                <Icon.ChevronRight width={10} height={10} />
              </span>
            </IconButton>
          }
        >
          <div className="rail-flyout-menu">
            {SHAPE_TOOLS.map((sId) => {
              const d = TOOL_REGISTRY[sId];
              const SIcon = Icon[d.icon];
              return (
                <Button
                  key={sId}
                  aria-pressed={tool === sId}
                  onClick={() => {
                    settingsStore.getState().updateShape({ lastShape: sId });
                    selectTool(sId);
                    setShapesOpen(false);
                  }}
                >
                  <SIcon width={16} height={16} aria-hidden />
                  <span>{d.label}</span>
                  <kbd className="rail-menu-kbd">{d.shortcut}</kbd>
                </Button>
              );
            })}
          </div>
        </Popover>
      </div>

      <div className="rail-flyout-wrap">
        <Popover
          label="Arrow and Line"
          side="right"
          open={arrowOpen}
          onOpenChange={(next) => {
            if (!next) setArrowOpen(false);
          }}
          trigger={
            <IconButton
              data-rail-item="true"
              tabIndex={nextTabIndex()}
              label="Arrow and Line"
              tooltip={`${TOOL_REGISTRY[lastArrow].label} (${TOOL_REGISTRY[lastArrow].shortcut})`}
              tooltipSide="right"
              className="tool-btn rail-tool-btn"
              data-tool-active={arrowActive ? 'true' : undefined}
              aria-pressed={arrowActive}
              data-testid="tool-arrow"
              onPointerDown={() => startHold(() => setArrowOpen(true))}
              onPointerUp={cancelHold}
              onPointerLeave={cancelHold}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('[data-flyout-chevron]')) {
                  e.preventDefault();
                  setArrowOpen((o) => !o);
                  return;
                }
                e.preventDefault();
                selectTool(lastArrow);
              }}
            >
              <span className="rail-btn-inner">
                <ArrowIcon aria-hidden />
                {settings.showShortcutHints && (
                  <span className="rail-shortcut-hint" aria-hidden>
                    {TOOL_REGISTRY[lastArrow].shortcut.replace('Shift+', '⇧')}
                  </span>
                )}
              </span>
              <span className="rail-corner-chevron" data-flyout-chevron="arrow" aria-hidden>
                <Icon.ChevronRight width={10} height={10} />
              </span>
            </IconButton>
          }
        >
          <div className="rail-flyout-menu">
            {ARROW_TOOLS.map((aId) => {
              const d = TOOL_REGISTRY[aId];
              const AIcon = Icon[d.icon];
              return (
                <Button
                  key={aId}
                  aria-pressed={tool === aId}
                  onClick={() => {
                    settingsStore.getState().updateArrow({ lastArrow: aId });
                    selectTool(aId);
                    setArrowOpen(false);
                  }}
                >
                  <AIcon width={16} height={16} aria-hidden />
                  <span>{d.label}</span>
                  <kbd className="rail-menu-kbd">{d.shortcut}</kbd>
                </Button>
              );
            })}
          </div>
        </Popover>
      </div>

      {renderToolBtn('text')}

      <span className="rail-divider" aria-hidden />
      {renderToolBtn('laser')}
    </nav>
  );
}
