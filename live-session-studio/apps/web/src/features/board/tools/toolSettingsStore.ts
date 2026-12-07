import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Role } from '@live-session-studio/protocol';
import type { BoardState, BoardTool } from '../boardStore';

export type ShapeToolId = 'rectangle' | 'ellipse' | 'triangle';
export type ArrowToolId = 'arrow' | 'line';
export type ArrowHead = 'end' | 'both' | 'none';
export type TextAlign = 'left' | 'center' | 'right';

export interface ToolSettingsState {
  role: Role;
  showShortcutHints: boolean;
  pen: { color: string; widthPx: number; snapShapes: boolean };
  highlighter: { color: string; widthPx: number };
  eraser: { widthPx: number };
  shape: { lastShape: ShapeToolId; stroke: string; fill: string | null; widthPx: number };
  arrow: { lastArrow: ArrowToolId; stroke: string; widthPx: number; head: ArrowHead };
  text: { color: string; fontSize: number; bold: boolean; align: TextAlign };
  laser: { color: string };
  setShowShortcutHints: (show: boolean) => void;
  updatePen: (patch: Partial<ToolSettingsState['pen']>) => void;
  updateHighlighter: (patch: Partial<ToolSettingsState['highlighter']>) => void;
  updateEraser: (patch: Partial<ToolSettingsState['eraser']>) => void;
  updateShape: (patch: Partial<ToolSettingsState['shape']>) => void;
  updateArrow: (patch: Partial<ToolSettingsState['arrow']>) => void;
  updateText: (patch: Partial<ToolSettingsState['text']>) => void;
  updateLaser: (patch: Partial<ToolSettingsState['laser']>) => void;
}

const storageKey = (role: Role) => `lss_tool_settings_${role}`;

function loadPersisted(role: Role): Partial<ToolSettingsState> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(storageKey(role));
    return raw ? (JSON.parse(raw) as Partial<ToolSettingsState>) : {};
  } catch {
    return {};
  }
}

function savePersisted(state: ToolSettingsState) {
  if (typeof localStorage === 'undefined') return;
  try {
    const {
      showShortcutHints,
      pen,
      highlighter,
      eraser,
      shape,
      arrow,
      text,
      laser,
    } = state;
    localStorage.setItem(
      storageKey(state.role),
      JSON.stringify({ showShortcutHints, pen, highlighter, eraser, shape, arrow, text, laser }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function createToolSettingsStore(role: Role): StoreApi<ToolSettingsState> {
  const saved = loadPersisted(role);
  const store = createStore<ToolSettingsState>((set, get) => ({
    role,
    showShortcutHints: saved.showShortcutHints ?? true,
    pen: {
      color: role === 'trainer' ? '#f43f5e' : '#38bdf8',
      widthPx: 4,
      snapShapes: true,
      ...saved.pen,
    },
    highlighter: {
      color: '#facc15',
      widthPx: 4,
      ...saved.highlighter,
    },
    eraser: {
      widthPx: 44,
      ...saved.eraser,
    },
    shape: {
      lastShape: 'rectangle',
      stroke: 'ink',
      fill: null,
      widthPx: 4,
      ...saved.shape,
    },
    arrow: {
      lastArrow: 'arrow',
      stroke: 'ink',
      widthPx: 4,
      head: 'end',
      ...saved.arrow,
    },
    text: {
      color: 'ink',
      fontSize: 24,
      bold: false,
      align: 'left',
      ...saved.text,
    },
    laser: {
      color: '#ef4444',
      ...saved.laser,
    },
    setShowShortcutHints: (showShortcutHints) => {
      set({ showShortcutHints });
      savePersisted(get());
    },
    updatePen: (patch) => {
      set((s) => ({ pen: { ...s.pen, ...patch } }));
      savePersisted(get());
    },
    updateHighlighter: (patch) => {
      set((s) => ({ highlighter: { ...s.highlighter, ...patch } }));
      savePersisted(get());
    },
    updateEraser: (patch) => {
      set((s) => ({ eraser: { ...s.eraser, ...patch } }));
      savePersisted(get());
    },
    updateShape: (patch) => {
      set((s) => ({ shape: { ...s.shape, ...patch } }));
      savePersisted(get());
    },
    updateArrow: (patch) => {
      set((s) => ({ arrow: { ...s.arrow, ...patch } }));
      savePersisted(get());
    },
    updateText: (patch) => {
      set((s) => ({ text: { ...s.text, ...patch } }));
      savePersisted(get());
    },
    updateLaser: (patch) => {
      set((s) => ({ laser: { ...s.laser, ...patch } }));
      savePersisted(get());
    },
  }));
  return store;
}

export function syncToolSettingsToBoard(
  tool: BoardTool,
  settings: ToolSettingsState,
  boardStore: StoreApi<BoardState>,
): void {
  const b = boardStore.getState();
  if (tool === 'pen') {
    b.setPenColor(settings.pen.color);
    b.setPenWidthPx(settings.pen.widthPx);
    b.setSnapShapes(settings.pen.snapShapes);
  } else if (tool === 'highlighter') {
    b.setHighlighterColor(settings.highlighter.color);
    b.setPenWidthPx(settings.highlighter.widthPx);
  } else if (tool === 'eraser') {
    b.setEraserSizePx(settings.eraser.widthPx);
  } else if (tool === 'rectangle' || tool === 'ellipse' || tool === 'triangle') {
    b.setPenColor(settings.shape.stroke);
    b.setShapeFill(settings.shape.fill);
    b.setPenWidthPx(settings.shape.widthPx);
  } else if (tool === 'arrow' || tool === 'line') {
    b.setPenColor(settings.arrow.stroke);
    b.setPenWidthPx(settings.arrow.widthPx);
    b.setArrowHead(settings.arrow.head);
  } else if (tool === 'text') {
    b.setTextFontSize(settings.text.fontSize);
    b.setTextBold(settings.text.bold);
    b.setTextAlign(settings.text.align);
  } else if (tool === 'laser') {
    b.setLaserColor(settings.laser.color);
  }
}
