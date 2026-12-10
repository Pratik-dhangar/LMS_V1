import { useRef, useState, type KeyboardEvent } from 'react';
import * as RadixPopover from '@radix-ui/react-popover';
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
  const optionsOpen = useStore(boardStore, (s) => s.toolOptionsOpen);
  const access = useStore(boardStore, (s) => s.toolAccess);
  const settings = useStore(settingsStore);
  const [shapesOpen, setShapesOpen] = useState(false);
  const [arrowOpen, setArrowOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectTool = (next: BoardTool, toggleOptions = true) => {
    const state = boardStore.getState();
    if (next !== 'select' && state.selectedIds.length > 0) state.setSelection([]);
    const hasOptions = next !== 'select' && next !== 'hand';
    state.setTool(next, hasOptions && (!toggleOptions || state.tool !== next || !state.toolOptionsOpen));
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
    disabled?: boolean,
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
        aria-expanded={id === 'select' || id === 'hand' ? undefined : active && optionsOpen}
        disabled={disabled}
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
      <div
        ref={railRef}
        role="group"
        className="tool-rail tool-rail-learner"
        aria-label="Board tools"
        data-testid="tool-rail"
        onKeyDown={handleRailKeyDown}
      >
        {access.select && renderToolBtn('select')}
        {access.view && renderToolBtn('hand')}
        {renderToolBtn('pen', undefined, undefined, !access.draw)}
        {renderToolBtn('highlighter', undefined, undefined, !access.draw)}
        {renderToolBtn('laser', 'Laser pointer', undefined, !access.draw)}
      </div>
    );
  }

  const lastShape: ShapeToolId = settings.shape.lastShape;
  const shapeActive = (SHAPE_TOOLS as readonly string[]).includes(tool);
  const ShapeIcon = Icon[TOOL_REGISTRY[lastShape].icon as IconName];

  const lastArrow: ArrowToolId = settings.arrow.lastArrow;
  const arrowActive = (ARROW_TOOLS as readonly string[]).includes(tool);
  const ArrowIcon = Icon[TOOL_REGISTRY[lastArrow].icon as IconName];

  return (
    <div
      ref={railRef}
      role="group"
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
      <RadixPopover.Root open={shapesOpen} onOpenChange={setShapesOpen}>
        <RadixPopover.Anchor asChild>
          <div className="rail-flyout-wrap">
            <IconButton
              data-rail-item="true"
              tabIndex={nextTabIndex()}
              label="Shapes"
              tooltip={`Shapes (${TOOL_REGISTRY[lastShape].shortcut})`}
              tooltipSide="right"
              className="tool-btn rail-tool-btn"
              data-tool-active={shapeActive ? 'true' : undefined}
              aria-pressed={shapeActive}
              aria-expanded={shapeActive && optionsOpen}
              data-testid="tool-shapes"
              onPointerDown={() => startHold(() => setShapesOpen(true))}
              onPointerUp={cancelHold}
              onPointerLeave={cancelHold}
              onClick={() => selectTool(lastShape)}
            >
              <span className="rail-btn-inner">
                <ShapeIcon aria-hidden />
                {settings.showShortcutHints && (
                  <span className="rail-shortcut-hint" aria-hidden>
                    {TOOL_REGISTRY[lastShape].shortcut}
                  </span>
                )}
              </span>
            </IconButton>
            <button
              type="button"
              className="rail-corner-chevron"
              aria-label="More shapes"
              data-testid="shapes-flyout-trigger"
              onClick={() => setShapesOpen((o) => !o)}
            >
              <Icon.ChevronRight width={10} height={10} aria-hidden />
            </button>
          </div>
        </RadixPopover.Anchor>
          <RadixPopover.Portal>
            <RadixPopover.Content aria-label="Shapes" className="ui-popover" side="right" sideOffset={10} collisionPadding={10}>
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
                        selectTool(sId, false);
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
            </RadixPopover.Content>
          </RadixPopover.Portal>
      </RadixPopover.Root>

      <RadixPopover.Root open={arrowOpen} onOpenChange={setArrowOpen}>
        <RadixPopover.Anchor asChild>
          <div className="rail-flyout-wrap">
            <IconButton
              data-rail-item="true"
              tabIndex={nextTabIndex()}
              label="Arrow and Line"
              tooltip={`${TOOL_REGISTRY[lastArrow].label} (${TOOL_REGISTRY[lastArrow].shortcut})`}
              tooltipSide="right"
              className="tool-btn rail-tool-btn"
              data-tool-active={arrowActive ? 'true' : undefined}
              aria-pressed={arrowActive}
              aria-expanded={arrowActive && optionsOpen}
              data-testid="tool-arrow"
              onPointerDown={() => startHold(() => setArrowOpen(true))}
              onPointerUp={cancelHold}
              onPointerLeave={cancelHold}
              onClick={() => selectTool(lastArrow)}
            >
              <span className="rail-btn-inner">
                <ArrowIcon aria-hidden />
                {settings.showShortcutHints && (
                  <span className="rail-shortcut-hint" aria-hidden>
                    {TOOL_REGISTRY[lastArrow].shortcut.replace('Shift+', '⇧')}
                  </span>
                )}
              </span>
            </IconButton>
            <button
              type="button"
              className="rail-corner-chevron"
              aria-label="More lines"
              data-testid="arrow-flyout-trigger"
              onClick={() => setArrowOpen((o) => !o)}
            >
              <Icon.ChevronRight width={10} height={10} aria-hidden />
            </button>
          </div>
        </RadixPopover.Anchor>
          <RadixPopover.Portal>
            <RadixPopover.Content aria-label="Arrow and Line" className="ui-popover" side="right" sideOffset={10} collisionPadding={10}>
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
                        selectTool(aId, false);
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
            </RadixPopover.Content>
          </RadixPopover.Portal>
      </RadixPopover.Root>

      {renderToolBtn('text')}

      <span className="rail-divider" aria-hidden />
      {renderToolBtn('laser')}
    </div>
  );
}
