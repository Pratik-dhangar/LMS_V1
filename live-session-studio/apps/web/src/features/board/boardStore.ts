import { createStore, type StoreApi } from 'zustand/vanilla';
import type {
  BoardObject,
  BucketObj,
  ImageObj,
  ProtocolMessage,
  Role,
  SnapshotPayload,
  Stroke,
  StrokeAnchor,
  TextObj,
  ToolAccess,
  ViewRect,
} from '@live-session-studio/protocol';
import {
  computeStrokeBounds,
  fit,
  panBy,
  zoomAt,
  type Camera,
} from './camera';
import { HistoryManager } from './history';
import { BoardReplica, type BoardStroke } from './replica';

export type { BoardStroke };
export type BoardTool = 'select' | 'pen' | 'eraser' | 'hand' | 'laser' | 'highlighter' | 'rectangle' | 'ellipse' | 'triangle' | 'arrow' | 'line' | 'text';

export interface LiveStroke extends BoardStroke {
  tool: 'pen' | 'highlighter';
  anchor?: StrokeAnchor;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface BoardInitOptions {
  width?: number;
  height?: number;
  role?: Role;
  withDemoObjects?: boolean;
}

export interface BoardState {
  camera: Camera;
  replica: BoardReplica;
  history: HistoryManager;
  strokes: BoardStroke[];
  liveStrokes: Record<string, LiveStroke>;
  objects: BoardObject[];
  selectedIds: string[];
  toolOptionsOpen: boolean;
  eraserPath: number[];
  role: Role;
  toolAccess: ToolAccess;
  tool: BoardTool;
  penColor: string;
  penWidthPx: number;
  eraserSizePx: number;
  showPeerCursor: boolean;
  sharePointer: boolean;
  highlighterColor: string;
  shapeFill: string | null;
  snapShapes: boolean;
  signalSound: boolean;
  editingTextId: string | null;
  pendingTextDraft: TextObj | null;
  textFontSize: number;
  textBold: boolean;
  textAlign: 'left' | 'center' | 'right';
  laserColor: string;
  arrowHead: 'end' | 'both' | 'none';
  renamingBucketId: string | null;
  setSnapShapes: (enabled: boolean) => void;
  setSignalSound: (enabled: boolean) => void;
  setEditingTextId: (id: string | null) => void;
  setPendingTextDraft: (draft: TextObj | null) => void;
  setTextFontSize: (size: number) => void;
  setTextBold: (bold: boolean) => void;
  setTextAlign: (align: 'left' | 'center' | 'right') => void;
  setLaserColor: (color: string) => void;
  setArrowHead: (head: 'end' | 'both' | 'none') => void;
  setRenamingBucketId: (id: string | null) => void;
  replaceLiveStrokePoints: (id: string, pts: number[]) => void;
  setHighlighterColor: (color: string) => void;
  setShapeFill: (color: string | null) => void;
  setShowPeerCursor: (show: boolean) => void;
  setSharePointer: (share: boolean) => void;
  viewport: ViewportSize;
  dirty: boolean;
  toastMessage: string | null;
  undoCount: number;
  redoCount: number;
  ephemeralState: Record<string, Record<string, unknown>>;

  // View-sync & overlay state
  learnerView: ViewRect | null;
  lastTrainerView: ViewRect | null;
  learnerMovedAway: boolean;
  viewAspect: number | null;
  setViewAspect: (aspect: number | null) => void;

  // Actions
  setTool: (tool: BoardTool, showOptions?: boolean) => void;
  setToolOptionsOpen: (open: boolean) => void;
  setRole: (role: Role) => void;
  setToolAccess: (access: Partial<ToolAccess>) => void;
  setPenColor: (color: string) => void;
  setPenWidthPx: (px: number) => void;
  setEraserSizePx: (px: number) => void;
  setSelection: (ids: string[]) => void;
  setEraserPath: (points: number[]) => void;
  setToastMessage: (msg: string | null) => void;
  setEphemeral: (topic: string, data: Record<string, unknown>) => void;
  syncHistoryCounts: () => void;

  setViewport: (width: number, height: number) => void;
  setCamera: (camera: Camera) => void;
  panBy: (dx: number, dy: number) => void;
  zoomAt: (px: number, py: number, factor: number) => void;
  resetView: () => void;
  fitView: (view: ViewRect) => void;

  setLearnerView: (view: ViewRect | null) => void;
  setLastTrainerView: (view: ViewRect | null) => void;
  setLearnerMovedAway: (moved: boolean) => void;

  beginLiveStroke: (
    id: string,
    color: string,
    width: number,
    author: Role,
    initialPts?: number[],
    tool?: 'pen' | 'highlighter',
    anchor?: StrokeAnchor,
  ) => void;
  appendLiveStrokePoints: (id: string, pts: readonly number[]) => void;
  commitLiveStroke: (
    id: string,
    pts: readonly number[],
    color?: string,
    width?: number,
    author?: Role,
    tool?: 'pen' | 'highlighter',
    anchor?: StrokeAnchor,
  ) => BoardStroke;

  // Authoritative replica & object mutations
  syncFromReplica: () => void;
  loadSnapshot: (snapshot: SnapshotPayload) => void;
  applyRemoteMessage: (msg: ProtocolMessage) => void;
  optimisticAddObject: (obj: BoardObject) => BoardObject;
  optimisticUpdateObject: (id: string, patch: Record<string, unknown>) => BoardObject | null;
  previewObjectUpdate: (id: string, patch: Record<string, unknown>) => void;
  optimisticDelete: (id: string) => { kind: 'stroke' | 'object'; prev: BoardStroke | BoardObject } | null;
  optimisticDeleteMany: (ids: readonly string[]) => void;
  optimisticRestore: (ids: readonly string[]) => void;
  optimisticClear: (scope: 'strokes' | 'objects' | 'all') => void;

  addRandomStrokes: (count: number) => void;
  clearStrokes: () => void;
  markClean: () => void;
}

function createDemoObjects(): BoardObject[] {
  const imageObj: ImageObj = {
    id: 'demo-image-1',
    kind: 'image',
    x: -360,
    y: -180,
    w: 280,
    h: 190,
    z: 1,
    rev: 1,
    src:
      'data:image/svg+xml;utf8,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="280" height="190" viewBox="0 0 280 190">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0%" stop-color="#1e293b"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs>' +
        '<rect width="280" height="190" fill="url(#g)"/>' +
        '<circle cx="75" cy="65" r="24" fill="#f59e0b"/>' +
        '<path d="M20 165 L105 85 L170 140 L215 100 L265 165 Z" fill="#38bdf8" opacity="0.85"/>' +
        '</svg>',
      ),
    title: 'Demo Diagram',
  };

  const textObj: TextObj = {
    id: 'demo-text-1',
    kind: 'text',
    x: -30,
    y: -140,
    w: 240,
    h: 120,
    z: 2,
    rev: 1,
    text: 'World-space Text Box\nOrigin (0, 0) is centred.',
    fontSize: 18,
    color: '#f8fafc',
  };

  const bucketObj: BucketObj = {
    id: 'demo-bucket-1',
    kind: 'bucket',
    x: 120,
    y: 40,
    w: 240,
    h: 170,
    z: 0,
    rev: 1,
    label: 'Concept Bucket',
    color: '#f59e0b',
  };

  return [bucketObj, imageObj, textObj];
}

export function createBoardStore(options: BoardInitOptions = {}): StoreApi<BoardState> {
  const width = options.width ?? 0;
  const height = options.height ?? 0;
  const role: Role = options.role ?? 'trainer';
  const initialViewport: ViewportSize = { width, height };
  const initCam: Camera =
    width > 0 && height > 0
      ? { scale: 1, tx: width / 2, ty: height / 2 }
      : { scale: 1, tx: 0, ty: 0 };

  const replica = new BoardReplica();
  const history = new HistoryManager();
  if (options.withDemoObjects !== false) {
    for (const obj of createDemoObjects()) {
      replica.applyLocalObjectAdd(obj);
    }
  }

  return createStore<BoardState>((set, get) => ({
    camera: initCam,
    replica,
    history,
    strokes: replica.getStrokes(),
    liveStrokes: {},
    objects: replica.getObjects(),
    selectedIds: [],
    toolOptionsOpen: false,
    eraserPath: [],
    role,
    toolAccess: { select: true, drag: true, draw: true, view: false },
    tool: 'pen',
    penColor: role === 'trainer' ? '#f43f5e' : '#38bdf8',
    penWidthPx: 4,
    eraserSizePx: 44,
    showPeerCursor:
      typeof localStorage !== 'undefined'
        ? localStorage.getItem(`lss_show_peer_cursor_${role}`) !== 'false'
        : true,
    sharePointer:
      typeof localStorage !== 'undefined'
        ? localStorage.getItem(`lss_share_pointer_${role}`) !== 'false'
        : true,
    viewAspect: null,
    setViewAspect: (viewAspect) => set({ viewAspect }),
    highlighterColor: '#facc15',
    shapeFill: null,
    snapShapes: true,
    signalSound: true,
    editingTextId: null,
    pendingTextDraft: null,
    textFontSize: 24,
    textBold: false,
    textAlign: 'left',
    laserColor: '#ef4444',
    arrowHead: 'end',
    renamingBucketId: null,
    setSnapShapes: (snapShapes) => set({ snapShapes }),
    setSignalSound: (signalSound) => set({ signalSound }),
    setEditingTextId: (editingTextId) => set({ editingTextId }),
    setPendingTextDraft: (pendingTextDraft) => set({ pendingTextDraft }),
    setTextFontSize: (textFontSize) => set({ textFontSize }),
    setTextBold: (textBold) => set({ textBold }),
    setTextAlign: (textAlign) => set({ textAlign }),
    setLaserColor: (laserColor) => set({ laserColor }),
    setArrowHead: (arrowHead) => set({ arrowHead }),
    setRenamingBucketId: (renamingBucketId) => set({ renamingBucketId }),
    replaceLiveStrokePoints: (id, pts) => set((state) => {
      const stroke = state.liveStrokes[id];
      return stroke ? { liveStrokes: { ...state.liveStrokes, [id]: { ...stroke, pts, bounds: computeStrokeBounds(pts, stroke.width) } }, dirty: true } : {};
    }),
    setHighlighterColor: (highlighterColor) => set({ highlighterColor }),
    setShapeFill: (shapeFill) => set({ shapeFill }),
    setShowPeerCursor: (showPeerCursor) => {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`lss_show_peer_cursor_${get().role}`, String(showPeerCursor));
      }
      set({ showPeerCursor });
    },
    setSharePointer: (sharePointer) => {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`lss_share_pointer_${get().role}`, String(sharePointer));
      }
      set({ sharePointer });
    },
    viewport: initialViewport,
    dirty: true,
    toastMessage: null,
    undoCount: 0,
    redoCount: 0,
    ephemeralState: {},
    learnerView: null,
    lastTrainerView: null,
    learnerMovedAway: false,

    setTool: (tool, showOptions) => set((state) => ({
      tool,
      toolOptionsOpen: showOptions ?? (tool === 'select' ? state.selectedIds.length > 0 : tool !== 'hand'),
    })),
    setToolOptionsOpen: (toolOptionsOpen) => set({ toolOptionsOpen }),
    setRole: (nextRole) => set({ role: nextRole }),
    setToolAccess: (access) =>
      set((s) => ({ toolAccess: { ...s.toolAccess, ...access } })),
    setPenColor: (penColor) => set({ penColor }),
    setPenWidthPx: (penWidthPx) => set({ penWidthPx }),
    setEraserSizePx: (eraserSizePx) => set({ eraserSizePx, dirty: true }),
    setSelection: (selectedIds) => set((state) => {
      if (selectedIds.length) return { selectedIds, toolOptionsOpen: true };
      if (!selectedIds.length && state.tool === 'select') return { selectedIds, toolOptionsOpen: false };
      return { selectedIds };
    }),
    setEraserPath: (eraserPath) => set({ eraserPath, dirty: true }),
    setToastMessage: (toastMessage) => set({ toastMessage }),
    setEphemeral: (topic, data) => set((s) => {
      const next = { ...s.ephemeralState };
      if (topic === 'qa_close') {
        if (data.id === next.qa_open?.id || typeof data.id !== 'string') {
          delete next.qa_open;
          delete next.qa_answer;
          delete next.qa_submit;
        }
      } else if (topic === 'qa_open') {
        next.qa_open = data;
        delete next.prompt;
        delete next.qa_answer;
        delete next.qa_submit;
      } else if (topic === 'media_state' && typeof data.id === 'string') {
        next[`media_state:${data.id}`] = data;
      } else {
        next[topic] = data;
      }
      return { ephemeralState: next };
    }),
    syncHistoryCounts: () =>
      set({
        undoCount: get().history.getUndoCount(),
        redoCount: get().history.getRedoCount(),
      }),

    setViewport: (nextW, nextH) => {
      const { viewport, camera, role, lastTrainerView, learnerMovedAway } = get();
      if (nextW <= 0 || nextH <= 0) return;
      if (viewport.width === nextW && viewport.height === nextH) return;

      let nextCam: Camera;
      if (role === 'learner' && lastTrainerView && !learnerMovedAway) {
        nextCam = fit(lastTrainerView, nextW, nextH);
      } else if (viewport.width <= 0 || viewport.height <= 0) {
        nextCam = { scale: camera.scale, tx: nextW / 2, ty: nextH / 2 };
      } else {
        nextCam = {
          scale: camera.scale,
          tx: camera.tx + (nextW - viewport.width) / 2,
          ty: camera.ty + (nextH - viewport.height) / 2,
        };
      }
      set({ viewport: { width: nextW, height: nextH }, camera: nextCam, dirty: true });
    },

    setCamera: (camera) => set({ camera, dirty: true }),

    panBy: (dx, dy) =>
      set((s) => ({
        camera: panBy(s.camera, dx, dy),
        dirty: true,
      })),

    zoomAt: (px, py, factor) =>
      set((s) => ({
        camera: zoomAt(s.camera, px, py, factor),
        dirty: true,
      })),

    resetView: () => {
      const { viewport } = get();
      const w = Math.max(1, viewport.width);
      const h = Math.max(1, viewport.height);
      set({
        camera: { scale: 1, tx: w / 2, ty: h / 2 },
        dirty: true,
      });
    },

    fitView: (view) => {
      const { viewport } = get();
      const w = Math.max(1, viewport.width);
      const h = Math.max(1, viewport.height);
      set({
        camera: fit(view, w, h),
        dirty: true,
      });
    },

    setLearnerView: (learnerView) => set({ learnerView }),
    setLastTrainerView: (lastTrainerView) => set({ lastTrainerView }),
    setLearnerMovedAway: (learnerMovedAway) => set({ learnerMovedAway }),

    beginLiveStroke: (id, color, strokeWidth, author, initialPts = [], tool = 'pen', anchor) => {
      const pts = [...initialPts];
      const live: LiveStroke = {
        id,
        pts,
        color,
        width: strokeWidth,
        author,
        tool,
        ...(anchor ? { anchor } : {}),
        bounds: computeStrokeBounds(pts, strokeWidth),
      };
      set((s) => ({
        liveStrokes: { ...s.liveStrokes, [id]: live },
        dirty: true,
      }));
    },

    appendLiveStrokePoints: (id, newPts) => {
      if (newPts.length < 2) return;
      const current = get().liveStrokes[id];
      if (!current) return;

      const updatedPts = [...current.pts];
      for (let i = 0; i + 1 < newPts.length; i += 2) {
        const x = newPts[i] ?? 0;
        const y = newPts[i + 1] ?? 0;
        updatedPts.push(x, y);
      }

      const updated: LiveStroke = {
        ...current,
        pts: updatedPts,
        bounds: computeStrokeBounds(updatedPts, current.width),
      };
      set((s) => ({
        liveStrokes: { ...s.liveStrokes, [id]: updated },
        dirty: true,
      }));
    },

    commitLiveStroke: (id, committedPts, color, strokeWidth, author, tool, anchor) => {
      const state = get();
      const existing = state.liveStrokes[id];
      const finalColor = color ?? existing?.color ?? state.penColor;
      const finalWidth =
        strokeWidth ??
        existing?.width ??
        Math.max(0.5, state.penWidthPx / state.camera.scale);
      const finalAuthor = author ?? existing?.author ?? state.role;
      const finalAnchor = anchor ?? existing?.anchor;
      const pts = committedPts.length >= 2 ? [...committedPts] : [...(existing?.pts ?? [])];
      if (pts.length === 2) {
        pts.push(pts[0] ?? 0, pts[1] ?? 0);
      }

      const { [id]: _removed, ...restLive } = state.liveStrokes;
      const stroke: Stroke = {
        id,
        pts,
        color: finalColor,
        width: finalWidth,
        author: finalAuthor,
        tool: tool ?? existing?.tool ?? 'pen',
        ...(finalAnchor ? { anchor: finalAnchor } : {}),
      };
      const committed = state.replica.applyLocalStrokeCommit(stroke);

      set({
        liveStrokes: restLive,
        strokes: state.replica.getStrokes(),
        dirty: true,
      });
      return committed;
    },

    syncFromReplica: () => {
      const r = get().replica;
      set({
        strokes: r.getStrokes(),
        objects: r.getObjects(),
        dirty: true,
      });
    },

    loadSnapshot: (snapshot) => {
      const state = get();
      state.replica.loadSnapshot(snapshot);
      const w = Math.max(1, state.viewport.width);
      const h = Math.max(1, state.viewport.height);
      set({
        strokes: state.replica.getStrokes(),
        objects: state.replica.getObjects(),
        toolAccess: { ...snapshot.toolAccess },
        ephemeralState: { ...snapshot.ephemeral },
        camera: fit(snapshot.view, w, h),
        selectedIds: [],
        liveStrokes: {},
        eraserPath: [],
        dirty: true,
      });
    },

    applyRemoteMessage: (msg) => {
      const state = get();
      if (msg.type === 'ephemeral') {
        const { topic, data } = msg.payload;
        if (topic !== 'view_info' && topic !== 'ping' && topic !== 'pong' && !topic.startsWith('rtc_')) state.setEphemeral(topic, data);
        return;
      }
      if (msg.type === 'snapshot') {
        state.loadSnapshot(msg.payload);
        return;
      }
      if (msg.type === 'tool_access') {
        set({ toolAccess: { ...msg.payload } });
        return;
      }
      if (msg.type === 'ack') {
        state.history.noteAck(msg.payload.id, msg.payload.rev);
        state.history.finishBucketDelete(msg.payload.id, []);
      } else if (msg.type === 'object_delete' && 'ids' in msg.payload && msg.payload.ids[0]) {
        state.history.finishBucketDelete(msg.payload.ids[0], msg.payload.ids);
      }
      state.replica.applyRemoteMessage(msg);
      if (msg.type === 'error') {
        if (msg.payload.code === 'ERR_STALE_REVISION') {
          set({ toastMessage: 'Updated by peer; synced to latest revision.' });
        } else if (
          msg.payload.code === 'ERR_FORBIDDEN' ||
          msg.payload.code === 'ERR_NOT_ADMITTED'
        ) {
          set({ toastMessage: msg.payload.message });
        }
      }
      let liveStrokes = state.liveStrokes;
      if (msg.type === 'clear' && msg.payload.scope !== 'objects') {
        liveStrokes = {};
      } else if (msg.type === 'stroke_begin') {
        liveStrokes = {
          ...liveStrokes,
          [msg.payload.id]: {
            id: msg.payload.id,
            pts: [],
            color: msg.payload.color,
            width: msg.payload.width,
            author: msg.from ?? (state.role === 'trainer' ? 'learner' : 'trainer'),
            tool: msg.payload.tool,
            ...(msg.payload.anchor ? { anchor: msg.payload.anchor } : {}),
            bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
          },
        };
      } else if (msg.type === 'stroke_commit') {
        const { [msg.payload.id]: _committed, ...remaining } = liveStrokes;
        liveStrokes = remaining;
      }
      const objects = state.replica.getObjects();
      set({
        strokes: state.replica.getStrokes(),
        objects,
        selectedIds: msg.type === 'object_delete' ? state.selectedIds.filter((id) => state.replica.getObject(id)) : state.selectedIds,
        undoCount: state.history.getUndoCount(),
        redoCount: state.history.getRedoCount(),
        liveStrokes,
        eraserPath: msg.type === 'clear' && msg.payload.scope !== 'objects' ? [] : state.eraserPath,
        dirty: true,
      });
    },

    optimisticAddObject: (obj) => {
      const state = get();
      const added = state.replica.applyLocalObjectAdd(obj);
      set({
        objects: state.replica.getObjects(),
        dirty: true,
      });
      return added;
    },

    previewObjectUpdate: (id, patch) => {
      const state = get();
      if (state.replica.applyLocalObjectUpdate(id, patch, false)) set({ objects: state.replica.getObjects(), dirty: true });
    },

    optimisticUpdateObject: (id, patch) => {
      const state = get();
      const updated = state.replica.applyLocalObjectUpdate(id, patch);
      if (updated) {
        set({
          objects: state.replica.getObjects(),
          dirty: true,
        });
      }
      return updated;
    },

    optimisticDelete: (id) => {
      const state = get();
      const deleted = state.replica.applyLocalDelete(id);
      if (deleted) {
        set((s) => ({
          strokes: state.replica.getStrokes(),
          objects: state.replica.getObjects(),
          selectedIds: s.selectedIds.filter((sid) => sid !== id),
          dirty: true,
        }));
      }
      return deleted;
    },

    optimisticDeleteMany: (ids) => {
      const state = get();
      const idSet = new Set(ids);
      state.replica.applyLocalDeleteMany(ids);
      set((s) => ({
        strokes: state.replica.getStrokes(),
        objects: state.replica.getObjects(),
        selectedIds: s.selectedIds.filter((sid) => !idSet.has(sid)),
        dirty: true,
      }));
    },

    optimisticRestore: (ids) => {
      const state = get();
      state.replica.applyLocalRestore(ids);
      set({
        strokes: state.replica.getStrokes(),
        objects: state.replica.getObjects(),
        dirty: true,
      });
    },

    optimisticClear: (scope) => {
      const state = get();
      state.replica.applyLocalClear(scope);
      set({
        strokes: state.replica.getStrokes(),
        objects: state.replica.getObjects(),
        liveStrokes: scope === 'objects' ? state.liveStrokes : {},
        eraserPath: scope === 'objects' ? state.eraserPath : [],
        selectedIds: scope === 'strokes' ? state.selectedIds : [],
        dirty: true,
      });
    },

    addRandomStrokes: (count) => {
      const colors = ['#f43f5e', '#38bdf8', '#22c55e', '#f59e0b', '#a855f7', '#e2e8f0'];
      const state = get();
      for (let i = 0; i < count; i++) {
        const cx = (Math.random() - 0.5) * 3200;
        const cy = (Math.random() - 0.5) * 2000;
        const pts: number[] = [];
        let px = cx;
        let py = cy;
        const segs = 6 + (i % 5);
        for (let j = 0; j < segs; j++) {
          pts.push(px, py);
          px += (Math.random() - 0.5) * 45;
          py += (Math.random() - 0.5) * 45;
        }
        const width = 2 + (i % 4);
        state.replica.applyLocalStrokeCommit({
          id: crypto.randomUUID(),
          pts,
          color: colors[i % colors.length] ?? '#f43f5e',
          width,
          author: 'trainer',
        });
      }
      set({
        strokes: state.replica.getStrokes(),
        dirty: true,
      });
    },

    clearStrokes: () => {
      const state = get();
      state.replica.applyLocalClear('strokes');
      set({
        strokes: state.replica.getStrokes(),
        liveStrokes: {},
        eraserPath: [],
        dirty: true,
      });
    },

    markClean: () => set({ dirty: false }),
  }));
}

export const defaultBoardStore = createBoardStore();
