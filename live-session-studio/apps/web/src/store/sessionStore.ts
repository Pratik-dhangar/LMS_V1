import { create } from 'zustand';
import type {
  Role,
  PeerState,
  ViewRect,
  ToolAccess,
  BoardObject,
  Stroke,
} from '@live-session-studio/protocol';
import type { TransportStatus } from '../features/session/transport';

interface SessionState {
  sessionId: string;
  role: Role;
  peerState: PeerState;
  connectionStatus: TransportStatus;
  lastError: string | null;
  retryCount: number;
  view: ViewRect;
  toolAccess: ToolAccess;
  objects: Record<string, BoardObject>;
  strokes: Stroke[];
  zoom: number;
  
  // Actions
  setSessionId: (id: string) => void;
  setRole: (role: Role) => void;
  setPeerState: (state: PeerState) => void;
  setConnectionState: (status: TransportStatus, lastError?: string | null, retryCount?: number) => void;
  updateView: (view: Partial<ViewRect>) => void;
  setToolAccess: (access: Partial<ToolAccess>) => void;
  setObjects: (objects: BoardObject[]) => void;
  addObject: (obj: BoardObject) => void;
  updateObject: (id: string, patch: Partial<BoardObject>, rev: number) => void;
  deleteObject: (id: string) => void;
  setStrokes: (strokes: Stroke[]) => void;
  addStroke: (stroke: Stroke) => void;
  setZoom: (zoom: number) => void;
}

export const useSessionStore = create<SessionState>((set) => ({
  sessionId: 'demo-session',
  role: 'trainer',
  peerState: 'waiting',
  connectionStatus: 'idle',
  lastError: null,
  retryCount: 0,
  view: { cx: 0, cy: 0, w: 1920, h: 1080 },
  toolAccess: { select: true, drag: true, draw: true, view: true },
  objects: {},
  strokes: [],
  zoom: 1.0,

  setSessionId: (sessionId) => set({ sessionId }),
  setRole: (role) => set({ role }),
  setPeerState: (peerState) => set({ peerState }),
  setConnectionState: (connectionStatus, lastError = null, retryCount) =>
    set((s) => ({
      connectionStatus,
      lastError,
      retryCount: retryCount ?? s.retryCount,
    })),
  updateView: (v) => set((s) => ({ view: { ...s.view, ...v } })),
  setToolAccess: (a) => set((s) => ({ toolAccess: { ...s.toolAccess, ...a } })),
  setObjects: (objs) =>
    set({
      objects: Object.fromEntries(objs.map((o) => [o.id, o])),
    }),
  addObject: (obj) =>
    set((s) => ({
      objects: { ...s.objects, [obj.id]: obj },
    })),
  updateObject: (id, patch, rev) =>
    set((s) => {
      const existing = s.objects[id];
      if (!existing) return s;
      return {
        objects: {
          ...s.objects,
          [id]: { ...existing, ...patch, rev } as BoardObject,
        },
      };
    }),
  deleteObject: (id) =>
    set((s) => {
      const { [id]: _, ...rest } = s.objects;
      return { objects: rest };
    }),
  setStrokes: (strokes) => set({ strokes }),
  addStroke: (stroke) => set((s) => ({ strokes: [...s.strokes, stroke] })),
  setZoom: (zoom) => set({ zoom }),
}));
