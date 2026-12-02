import React from 'react';
import type { StoreApi } from 'zustand/vanilla';
import {
  Eraser,
  Eye,
  Hand,
  ImagePlus,
  MousePointer2,
  PackagePlus,
  PenLine,
  Redo2,
  Type,
  Undo2,
  Wifi,
} from 'lucide-react';
import type {
  BucketObj,
  ImageObj,
  ProtocolMessage,
  Role,
  TextObj,
  ToolAccess,
} from '@live-session-studio/protocol';
import {
  performRedo,
  performUndo,
  sendObjectAdd,
  sendObjectUpdate,
} from './boardActions';
import { createBoardStore, type BoardState, type BoardTool } from './boardStore';
import { BoardViewport } from './BoardViewport';
import {
  BUCKET_COLORS,
  BUCKET_DEFAULT_HEIGHT,
  BUCKET_DEFAULT_WIDTH,
  findFirstFreeBucketSpot,
} from './bucketLayout';
import { toView } from './camera';
import { FakeAuthority, LoopbackRelay } from './loopbackRelay';
import { ViewSyncController, type SendRelayFn } from './viewSync';

function applyIncomingStrokeMessage(store: StoreApi<BoardState>, msg: ProtocolMessage): void {
  const s = store.getState();
  if (msg.type === 'stroke_begin') {
    s.beginLiveStroke(msg.payload.id, msg.payload.color, msg.payload.width, msg.from ?? 'trainer');
  } else if (msg.type === 'stroke_points') {
    s.appendLiveStrokePoints(msg.payload.id, msg.payload.pts);
  }
}

export interface HarnessRuntime {
  authority: FakeAuthority;
  relay: LoopbackRelay;
  trainerStore: StoreApi<BoardState>;
  learnerStore: StoreApi<BoardState>;
  trainerSync: ViewSyncController;
  learnerSync: ViewSyncController;
  send: SendRelayFn;
}

declare global {
  interface Window {
    __HARNESS_RUNTIME__?: HarnessRuntime;
    __BRIDGE_SEND__?: (
      from: Role,
      type: string,
      payload: Record<string, unknown>,
      ts?: number,
    ) => void;
    __RECEIVE_MSG__?: (msg: ProtocolMessage) => void;
  }
}

const DEMO_IMAGE_SVGS: Record<string, string> = {
  Apple:
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">' +
        '<rect width="120" height="120" rx="16" fill="#1e293b"/>' +
        '<circle cx="60" cy="66" r="34" fill="#ef4444"/>' +
        '<path d="M60 32 Q68 18 78 22 Q70 34 60 32 Z" fill="#22c55e"/>' +
        '</svg>',
    ),
  Banana:
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">' +
        '<rect width="120" height="120" rx="16" fill="#1e293b"/>' +
        '<path d="M28 82 Q62 96 92 42 Q82 70 34 74 Z" fill="#facc15" stroke="#eab308" stroke-width="4"/>' +
        '</svg>',
    ),
};

function useStoreSnapshot<T>(store: StoreApi<BoardState>, selector: (s: BoardState) => T): T {
  const [val, setVal] = React.useState<T>(() => selector(store.getState()));
  React.useEffect(() => {
    setVal(selector(store.getState()));
    return store.subscribe((next) => {
      const nextVal = selector(next);
      setVal((prev) => (Object.is(prev, nextVal) ? prev : nextVal));
    });
  }, [store, selector]);
  return val;
}

export const HarnessPage: React.FC = () => {
  const runtimeRef = React.useRef<HarnessRuntime | null>(null);
  if (runtimeRef.current === null) {
    const authority = new FakeAuthority();
    const relay = new LoopbackRelay(0, { authority });
    const trainerStore = createBoardStore({
      width: 1440,
      height: 900,
      role: 'trainer',
      withDemoObjects: false,
    });
    const learnerStore = createBoardStore({
      width: 844,
      height: 390,
      role: 'learner',
      withDemoObjects: false,
    });

    // Initialize learner with authority's initial toolAccess (all false by default or matching trainer)
    const initAccess: ToolAccess = { select: false, drag: false, draw: false, view: false };
    trainerStore.getState().setToolAccess(initAccess);
    learnerStore.getState().setToolAccess(initAccess);

    const send: SendRelayFn = (from, type, payload, ts) => {
      if (window.__BRIDGE_SEND__) {
        window.__BRIDGE_SEND__(from, type, payload as unknown as Record<string, unknown>, ts);
        return;
      }
      relay.send(from, type, payload, ts);
    };

    const trainerSync = new ViewSyncController({
      store: trainerStore,
      role: 'trainer',
      send,
    });
    const learnerSync = new ViewSyncController({
      store: learnerStore,
      role: 'learner',
      send,
    });

    runtimeRef.current = {
      authority,
      relay,
      trainerStore,
      learnerStore,
      trainerSync,
      learnerSync,
      send,
    };
  }
  const rt = runtimeRef.current;

  const tool = useStoreSnapshot(rt.trainerStore, React.useCallback((s) => s.tool, []));
  const learnerTool = useStoreSnapshot(rt.learnerStore, React.useCallback((s) => s.tool, []));
  const toolAccess = useStoreSnapshot(rt.trainerStore, React.useCallback((s) => s.toolAccess, []));
  const undoCount = useStoreSnapshot(rt.trainerStore, React.useCallback((s) => s.undoCount, []));
  const redoCount = useStoreSnapshot(rt.trainerStore, React.useCallback((s) => s.redoCount, []));
  const selectedIds = useStoreSnapshot(rt.trainerStore, React.useCallback((s) => s.selectedIds, []));
  const [latencyMs, setLatencyMs] = React.useState<number>(() => rt.relay.getLatencyMs());
  const itemSeqRef = React.useRef(0);

  const singleRole = React.useMemo<Role | null>(() => {
    if (typeof window === 'undefined') return null;
    const r = new URLSearchParams(window.location.search).get('role');
    return r === 'trainer' || r === 'learner' ? r : null;
  }, []);

  React.useEffect(() => {
    window.__HARNESS_RUNTIME__ = rt;
    window.__RECEIVE_MSG__ = (msg: ProtocolMessage) => {
      const targetStore = singleRole === 'learner' ? rt.learnerStore : rt.trainerStore;
      const targetSync = singleRole === 'learner' ? rt.learnerSync : rt.trainerSync;
      targetSync.handleIncoming(msg);
      applyIncomingStrokeMessage(targetStore, msg);
      targetStore.getState().applyRemoteMessage(msg);
    };

    const unsubTrainer = rt.relay.subscribe('trainer', (msg) => {
      rt.trainerSync.handleIncoming(msg);
      applyIncomingStrokeMessage(rt.trainerStore, msg);
      rt.trainerStore.getState().applyRemoteMessage(msg);
    });
    const unsubLearner = rt.relay.subscribe('learner', (msg) => {
      rt.learnerSync.handleIncoming(msg);
      applyIncomingStrokeMessage(rt.learnerStore, msg);
      rt.learnerStore.getState().applyRemoteMessage(msg);
    });

    // Initial sync from trainer -> learner on mount
    if (!singleRole || singleRole === 'trainer') {
      rt.trainerSync.notifyLocalGestureEnd();
    }
    if (!singleRole || singleRole === 'learner') {
      rt.learnerSync.notifyLearnerViewChanged();
    }

    return () => {
      unsubTrainer();
      unsubLearner();
      rt.trainerSync.dispose();
      rt.learnerSync.dispose();
      rt.relay.dispose();
      delete window.__HARNESS_RUNTIME__;
      delete window.__RECEIVE_MSG__;
    };
  }, [rt, singleRole]);

  // Keyboard shortcuts for trainer Undo / Redo
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        performUndo(rt.trainerStore, rt.send);
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        performRedo(rt.trainerStore, rt.send);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rt]);

  const setBothAccess = (key: keyof ToolAccess): void => {
    const cur = rt.trainerStore.getState().toolAccess;
    const next: ToolAccess = { ...cur, [key]: !cur[key] };
    rt.trainerStore.getState().setToolAccess(next);
    rt.send('trainer', 'tool_access', next);
  };

  const toggleLatency = (): void => {
    const next = latencyMs === 0 ? 120 : 0;
    setLatencyMs(next);
    rt.relay.setLatencyMs(next);
  };

  const handleAddBucket = (): void => {
    const s = rt.trainerStore.getState();
    const view = toView(s.camera, Math.max(1, s.viewport.width), Math.max(1, s.viewport.height));
    const existingBuckets = s.objects.filter((o): o is BucketObj => o.kind === 'bucket');
    const spot = findFirstFreeBucketSpot(view, existingBuckets, BUCKET_DEFAULT_WIDTH, BUCKET_DEFAULT_HEIGHT);
    itemSeqRef.current += 1;
    const maxZ = s.objects.reduce((m, o) => Math.max(m, o.z), 0);
    const bucket: BucketObj = {
      id: crypto.randomUUID(),
      kind: 'bucket',
      x: spot.x,
      y: spot.y,
      w: BUCKET_DEFAULT_WIDTH,
      h: BUCKET_DEFAULT_HEIGHT,
      z: maxZ + 1,
      rev: 1,
      label: `Bucket ${itemSeqRef.current}`,
      color: BUCKET_COLORS[(itemSeqRef.current - 1) % BUCKET_COLORS.length] ?? BUCKET_COLORS[0],
    };
    sendObjectAdd(rt.trainerStore, bucket, rt.send, true);
  };

  const handleAddDemoImage = (title = 'Apple'): void => {
    const s = rt.trainerStore.getState();
    const view = toView(s.camera, Math.max(1, s.viewport.width), Math.max(1, s.viewport.height));
    itemSeqRef.current += 1;
    const maxZ = s.objects.reduce((m, o) => Math.max(m, o.z), 0);
    const img: ImageObj = {
      id: crypto.randomUUID(),
      kind: 'image',
      x: Math.round(view.cx - 220 + (itemSeqRef.current % 4) * 110),
      y: Math.round(view.cy - 180),
      w: 96,
      h: 96,
      z: maxZ + 1,
      rev: 1,
      src: DEMO_IMAGE_SVGS[title] ?? DEMO_IMAGE_SVGS['Apple']!,
      title,
    };
    sendObjectAdd(rt.trainerStore, img, rt.send, true);
  };

  const handleAddText = (): void => {
    const s = rt.trainerStore.getState();
    const view = toView(s.camera, Math.max(1, s.viewport.width), Math.max(1, s.viewport.height));
    itemSeqRef.current += 1;
    const maxZ = s.objects.reduce((m, o) => Math.max(m, o.z), 0);
    const txt: TextObj = {
      id: crypto.randomUUID(),
      kind: 'text',
      x: Math.round(view.cx - 100),
      y: Math.round(view.cy - 40),
      w: 200,
      h: 80,
      z: maxZ + 1,
      rev: 1,
      text: 'Double-click to edit',
      fontSize: 16,
      color: '#f8fafc',
    };
    sendObjectAdd(rt.trainerStore, txt, rt.send, true);
  };

  const handleBucketColor = (color: string): void => {
    const selectedId = selectedIds[0];
    if (!selectedId) return;
    const prev = rt.trainerStore.getState().replica.getObject(selectedId);
    if (!prev || prev.kind !== 'bucket') return;
    const baseRev = prev.rev;
    sendObjectUpdate(rt.trainerStore, selectedId, { color }, rt.send);
    rt.trainerStore.getState().history.push({
      kind: 'object_update',
      id: selectedId,
      expectedRev: baseRev + 1,
      beforePatch: { color: prev.color },
      afterPatch: { color },
    });
    rt.trainerStore.getState().syncHistoryCounts();
  };

  const setTrainerTool = (t: BoardTool): void => {
    rt.trainerStore.getState().setTool(t);
  };

  const setLearnerTool = (t: BoardTool): void => {
    rt.learnerStore.getState().setTool(t);
  };

  return (
    <div className={`min-h-screen w-screen bg-neutral-950 text-neutral-100 ${singleRole === 'learner' ? 'p-0' : 'p-4'} overflow-auto`}>
      {singleRole !== 'learner' && (
      <header className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-3 border-b border-neutral-800">
        <div>
          <h1 className="text-base font-bold">Infinite Canvas Mirrored Harness</h1>
          <p className="text-xs text-neutral-400">
            FakeAuthority Protocol v1 Relay: Trainer (1440×900) &harr; Learner (844×390)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { id: 'select', label: 'Select', icon: MousePointer2 },
              { id: 'pen', label: 'Pen', icon: PenLine },
              { id: 'eraser', label: 'Eraser', icon: Eraser },
              { id: 'hand', label: 'Hand', icon: Hand },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              data-testid={`tool-${id}`}
              onClick={() => setTrainerTool(id)}
              className={`px-2.5 py-1.5 rounded flex items-center gap-1 border ${
                tool === id
                  ? 'bg-sky-600 border-sky-400 text-white'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-300 hover:bg-neutral-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}

          <span className="h-5 w-px bg-neutral-800 mx-1" />

          <button
            type="button"
            data-testid="add-bucket"
            onClick={handleAddBucket}
            className="px-2.5 py-1.5 rounded flex items-center gap-1 bg-neutral-800 border border-neutral-700 hover:bg-neutral-700"
          >
            <PackagePlus className="w-3.5 h-3.5" />
            Bucket
          </button>
          <button
            type="button"
            data-testid="add-image"
            onClick={() => handleAddDemoImage('Apple')}
            className="px-2.5 py-1.5 rounded flex items-center gap-1 bg-neutral-800 border border-neutral-700 hover:bg-neutral-700"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Image
          </button>
          <button
            type="button"
            data-testid="add-text"
            onClick={handleAddText}
            className="px-2.5 py-1.5 rounded flex items-center gap-1 bg-neutral-800 border border-neutral-700 hover:bg-neutral-700"
          >
            <Type className="w-3.5 h-3.5" />
            Text
          </button>

          <span className="h-5 w-px bg-neutral-800 mx-1" />

          <button
            type="button"
            data-testid="undo-btn"
            disabled={undoCount === 0}
            onClick={() => performUndo(rt.trainerStore, rt.send)}
            className="px-2 py-1.5 rounded flex items-center gap-1 bg-neutral-800 border border-neutral-700 disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Undo
          </button>
          <button
            type="button"
            data-testid="redo-btn"
            disabled={redoCount === 0}
            onClick={() => performRedo(rt.trainerStore, rt.send)}
            className="px-2 py-1.5 rounded flex items-center gap-1 bg-neutral-800 border border-neutral-700 disabled:opacity-40"
          >
            <Redo2 className="w-3.5 h-3.5" />
            Redo
          </button>

          <span className="h-5 w-px bg-neutral-800 mx-1" />

          <div className="flex items-center gap-1" data-testid="bucket-color-picker">
            {BUCKET_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                data-testid={`bucket-color-${c}`}
                onClick={() => handleBucketColor(c)}
                style={{ backgroundColor: c }}
                className="w-4 h-4 rounded-full border border-white/40 hover:scale-110 transition-transform"
                title={`Bucket color ${c}`}
              />
            ))}
          </div>

          <span className="h-5 w-px bg-neutral-800 mx-1" />

          {(['select', 'drag', 'draw', 'view'] as const).map((k) => {
            const testId = k === 'view' ? 'toggle-learner-view' : `toggle-learner-${k}`;
            const active = toolAccess[k];
            return (
              <button
                key={k}
                type="button"
                data-testid={testId}
                onClick={() => setBothAccess(k)}
                className={`px-2 py-1.5 rounded flex items-center gap-1 font-medium border ${
                  active
                    ? 'bg-emerald-700/80 border-emerald-500 text-white'
                    : 'bg-neutral-800 border-neutral-700 text-neutral-300 hover:bg-neutral-700'
                }`}
              >
                {k === 'view' && <Eye className="w-3 h-3" />}
                {k}: {active ? 'ON' : 'OFF'}
              </button>
            );
          })}

          <button
            type="button"
            data-testid="toggle-latency"
            onClick={toggleLatency}
            className={`px-2.5 py-1.5 rounded flex items-center gap-1 font-medium border ${
              latencyMs > 0
                ? 'bg-amber-700/80 border-amber-500 text-white'
                : 'bg-neutral-800 border-neutral-700 text-neutral-300 hover:bg-neutral-700'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" />
            {latencyMs} ms
          </button>
        </div>
      </header>
      )}

      <div className="flex flex-wrap gap-6 items-start">
        {singleRole !== 'learner' && (
          <section>
            <div className="text-xs font-semibold text-neutral-300 mb-1.5">
              Trainer Desktop (1440×900)
            </div>
            <div
              style={{ width: 1440, height: 900 }}
              className="border border-neutral-700 rounded-lg overflow-hidden shadow-2xl"
            >
              <BoardViewport
                store={rt.trainerStore}
                viewSync={rt.trainerSync}
                send={rt.send}
                testId="desktop-board"
                showLearnerOverlay
                learnerViewport={{ width: 844, height: 390 }}
                className="w-full h-full"
              />
            </div>
          </section>
        )}

        {singleRole !== 'trainer' && (
          <section>
            <div className="flex items-center justify-between text-xs font-semibold text-neutral-300 mb-1.5">
              <span>Learner Phone (844×390)</span>
              <div className="flex items-center gap-1">
                {(['select', 'pen', 'hand'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    data-testid={`learner-tool-${t}`}
                    onClick={() => setLearnerTool(t)}
                    className={`px-2 py-0.5 rounded border text-[11px] ${
                      learnerTool === t
                        ? 'bg-sky-600 border-sky-400 text-white'
                        : 'bg-neutral-800 border-neutral-700 text-neutral-300'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <div
              style={{ width: 844, height: 390 }}
              className="border border-neutral-700 rounded-lg overflow-hidden shadow-2xl"
            >
              <BoardViewport
                store={rt.learnerStore}
                viewSync={rt.learnerSync}
                send={rt.send}
                testId="phone-board"
                className="w-full h-full"
              />
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
