import React from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { ArrowObj, BucketObj, PdfObj, StrokeAnchor } from '@live-session-studio/protocol';
import { sendObjectUpdate, sendStrokeEdit } from './boardActions';
import type { BoardState } from './boardStore';
import {
  clampBucketMove,
  clampBucketResize,
  computeBucketLayout,
  findCollectionBucket,
} from './bucketLayout';
import { screenToWorld } from './camera';
import { clipStrokes } from './eraser';
import { isTypingTarget, shortcutForEvent } from './shortcuts';
import { constrainLine, recognizeShape, resamplePoints } from './shapeRecognizer';
import { arrowEndpoints, arrowFromEndpoints } from './arrowGeometry';
import { canonicalStrokePoints } from './strokePoints';
import type { SendRelayFn, ViewSyncController } from './viewSync';

export const STROKE_BATCH_MS = 50;
export const OBJECT_UPDATE_THROTTLE_MS = 50; // ~20 updates/sec

interface PointerSample {
  x: number;
  y: number;
}

interface SafariGestureEvent extends Event {
  scale: number;
  clientX: number;
  clientY: number;
}

export interface PointerRouterOptions {
  viewSync?: ViewSyncController;
  send?: SendRelayFn;
}

export interface PointerRouterHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => void;
}

function getTwoPointers(map: Map<number, PointerSample>): [PointerSample, PointerSample] | null {
  if (map.size !== 2) return null;
  const iter = map.values();
  const a = iter.next().value;
  const b = iter.next().value;
  if (!a || !b) return null;
  return [a, b];
}

/**
 * Safari desktop trackpad pinch support via proprietary gesture* events.
 * Can only be verified manually on macOS Safari (Chromium uses ctrl+wheel).
 */
export function attachSafariGestureListeners(
  el: HTMLElement,
  store: StoreApi<BoardState>,
  viewSync?: ViewSyncController,
): () => void {
  if (!('ongesturestart' in window)) {
    return () => { };
  }

  let lastScale = 1;

  const onGestureStart = (raw: Event): void => {
    raw.preventDefault();
    const e = raw as SafariGestureEvent;
    lastScale = e.scale || 1;
    if (store.getState().toolAccess.view || store.getState().role === 'trainer') {
      viewSync?.notifyLocalGestureStart();
    }
  };

  const onGestureChange = (raw: Event): void => {
    raw.preventDefault();
    const e = raw as SafariGestureEvent;
    const state = store.getState();
    const canView = state.role === 'trainer' || state.toolAccess.view;
    if (!canView) return;

    const scale = e.scale || 1;
    const factor = scale / Math.max(0.01, lastScale);
    lastScale = scale;

    const rect = el.getBoundingClientRect();
    const cx = (e.clientX || rect.left + rect.width / 2) - rect.left;
    const cy = (e.clientY || rect.top + rect.height / 2) - rect.top;
    state.zoomAt(cx, cy, factor);
    viewSync?.notifyLocalGestureMove();
  };

  const onGestureEnd = (raw: Event): void => {
    raw.preventDefault();
    lastScale = 1;
    viewSync?.notifyLocalGestureEnd();
  };

  el.addEventListener('gesturestart', onGestureStart, { passive: false });
  el.addEventListener('gesturechange', onGestureChange, { passive: false });
  el.addEventListener('gestureend', onGestureEnd, { passive: false });

  return () => {
    el.removeEventListener('gesturestart', onGestureStart);
    el.removeEventListener('gesturechange', onGestureChange);
    el.removeEventListener('gestureend', onGestureEnd);
  };
}

export function usePointerRouter(
  store: StoreApi<BoardState>,
  containerRef: React.RefObject<HTMLDivElement | null>,
  options: PointerRouterOptions = {},
): PointerRouterHandlers {
  const { viewSync, send } = options;
  const pointersRef = React.useRef<Map<number, PointerSample>>(new Map());
  const activeStrokeIdRef = React.useRef<string | null>(null);
  const pendingStrokePtsRef = React.useRef<number[]>([]);
  const batchTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPanningRef = React.useRef(false);
  const spaceHeldRef = React.useRef(false);
  const wheelEndTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const morphFrame = React.useRef<number>(0);
  const rawStroke = React.useRef<number[]>([]);
  const cleanStroke = React.useRef<number[] | null>(null);
  const cancelSnap = React.useCallback(() => {
    if (snapTimer.current !== null) clearTimeout(snapTimer.current);
    snapTimer.current = null;
    cancelAnimationFrame(morphFrame.current);
  }, []);
  React.useEffect(() => cancelSnap, [cancelSnap]);
  const scheduleSnap = React.useCallback(() => {
    cancelSnap();
    snapTimer.current = setTimeout(() => {
      const state = store.getState(), id = activeStrokeIdRef.current;
      if (!id || !state.snapShapes || state.liveStrokes[id]?.tool !== 'pen' || (state.role === 'learner' && !state.toolAccess.draw)) return;
      const result = recognizeShape(rawStroke.current, state.camera.scale);
      if (!result) return;
      cleanStroke.current = result.pts;
      const count = Math.max(rawStroke.current.length, result.pts.length) / 2;
      const from = resamplePoints(rawStroke.current, count), to = resamplePoints(result.pts, count);
      const started = performance.now();
      const morph = (now: number) => {
        if (activeStrokeIdRef.current !== id) return;
        const t = Math.min(1, (now - started) / 120);
        store.getState().replaceLiveStrokePoints(id, t === 1 ? result.pts : from.map((n, i) => n + (to[i]! - n) * t));
        if (t < 1) morphFrame.current = requestAnimationFrame(morph);
      };
      morphFrame.current = requestAnimationFrame(morph);
    }, 450);
  }, [store, cancelSnap]);
  React.useEffect(() => store.subscribe(state => {
    const id = activeStrokeIdRef.current;
    if (!id || (state.role !== 'learner' || state.toolAccess.draw)) return;
    activeStrokeIdRef.current = null;
    cancelSnap();
    if (batchTimerRef.current !== null) clearTimeout(batchTimerRef.current);
    batchTimerRef.current = null;
    pendingStrokePtsRef.current = [];
    cleanStroke.current = null;
    rawStroke.current = [];
    const liveStrokes = { ...state.liveStrokes };
    delete liveStrokes[id];
    store.setState({ liveStrokes, dirty: true });
  }), [store, cancelSnap]);

  // Eraser & PDF anchor state
  const isErasingRef = React.useRef(false);
  const activeAnchorRef = React.useRef<{ anchor: StrokeAnchor; x: number; y: number; w: number; h: number } | null>(null);
  const eraserAnchorRef = React.useRef<{ anchor: StrokeAnchor; x: number; y: number; w: number; h: number } | null>(null);
  const arrowDrag = React.useRef<{ original: ArrowObj; index: number; fixed: PointerSample; patch: ReturnType<typeof arrowFromEndpoints>; lastSent: number; moved: boolean } | null>(null);

  // Object drag / resize state
  const activeDragRef = React.useRef<{
    id: string;
    kind: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origBucketId: string | null;
    currentBucketId: string | null;
    w: number;
    h: number;
    startWorldX: number;
    startWorldY: number;
    curX: number;
    curY: number;
    lastSentAt: number;
    moved: boolean;
  } | null>(null);

  const activeResizeRef = React.useRef<{
    id: string;
    kind: string;
    x: number;
    y: number;
    startW: number;
    startH: number;
    startWorldX: number;
    startWorldY: number;
    curW: number;
    curH: number;
    lastSentAt: number;
    resized: boolean;
  } | null>(null);

  const flushStrokePoints = React.useCallback((): void => {
    if (batchTimerRef.current !== null) {
      clearTimeout(batchTimerRef.current);
      batchTimerRef.current = null;
    }
    const id = activeStrokeIdRef.current;
    if (!id || pendingStrokePtsRef.current.length < 2) return;
    const pts = pendingStrokePtsRef.current.splice(0, pendingStrokePtsRef.current.length);
    const state = store.getState();
    if (state.liveStrokes[id]) send?.(state.role, 'stroke_points', { id, pts });
  }, [store, send]);

  const scheduleStrokeBatch = React.useCallback((): void => {
    if (batchTimerRef.current !== null) return;
    batchTimerRef.current = setTimeout(() => {
      batchTimerRef.current = null;
      flushStrokePoints();
    }, STROKE_BATCH_MS);
  }, [flushStrokePoints]);

  const finishActiveStroke = React.useCallback((): void => {
    cancelSnap();
    const id = activeStrokeIdRef.current;
    if (!id) return;
    flushStrokePoints();
    const state = store.getState();
    const live = state.liveStrokes[id];
    if (live) {
      const anchorCtx = activeAnchorRef.current;
      const strokeAnchor = anchorCtx?.anchor;
      const committedPts = canonicalStrokePoints(
        live.pts.length === 2
          ? [live.pts[0] ?? 0, live.pts[1] ?? 0, live.pts[0] ?? 0, live.pts[1] ?? 0]
          : [...(cleanStroke.current ?? live.pts)], live.width);
      state.commitLiveStroke(id, committedPts, live.color, live.width, live.author, live.tool, strokeAnchor);
      send?.(state.role, 'stroke_commit', {
        id,
        pts: committedPts,
        color: live.color,
        width: live.width,
        tool: live.tool,
        ...(strokeAnchor ? { anchor: strokeAnchor } : {}),
      });
      if (state.role === 'trainer') {
        state.history.push({
          kind: 'stroke_add',
          stroke: {
            id,
            pts: committedPts,
            color: live.color,
            width: live.width,
            author: live.author,
            tool: live.tool,
            ...(strokeAnchor ? { anchor: strokeAnchor } : {}),
          },
        });
        state.syncHistoryCounts();
      }
    }
    activeStrokeIdRef.current = null;
    activeAnchorRef.current = null;
    cleanStroke.current = null;
    rawStroke.current = [];
  }, [store, send, flushStrokePoints, cancelSnap]);

  // Track Space key for temporary hand/pan mode
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (shortcutForEvent(e, store.getState().role) !== 'panHold' || isTypingTarget(e.target)) return;
      e.preventDefault();
      spaceHeldRef.current = true;
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code === 'Space') {
        spaceHeldRef.current = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Non-passive wheel listener + Safari gesture listeners
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const state = store.getState();
      const canView = state.role === 'trainer' || state.toolAccess.view;
      if (!canView) return;

      const lineMult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1;
      const dx = e.deltaX * lineMult;
      const dy = e.deltaY * lineMult;

      viewSync?.notifyLocalGestureStart();

      if (e.ctrlKey) {
        const rect = el.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const clampedDelta = Math.max(-100, Math.min(100, dy));
        const factor = Math.exp(-clampedDelta * 0.006);
        state.zoomAt(px, py, factor);
      } else {
        state.panBy(-dx, -dy);
      }

      viewSync?.notifyLocalGestureMove();
      if (wheelEndTimerRef.current !== null) {
        clearTimeout(wheelEndTimerRef.current);
      }
      wheelEndTimerRef.current = setTimeout(() => {
        wheelEndTimerRef.current = null;
        viewSync?.notifyLocalGestureEnd(true);
      }, 150);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    const cleanupSafari = attachSafariGestureListeners(el, store, viewSync);

    return () => {
      el.removeEventListener('wheel', onWheel);
      cleanupSafari();
      if (wheelEndTimerRef.current !== null) {
        clearTimeout(wheelEndTimerRef.current);
        wheelEndTimerRef.current = null;
      }
      if (batchTimerRef.current !== null) {
        clearTimeout(batchTimerRef.current);
        batchTimerRef.current = null;
      }
    };
  }, [store, containerRef, viewSync]);

  const toLocal = (e: React.PointerEvent<HTMLDivElement>): PointerSample => {
    const el = containerRef.current;
    if (!el) return { x: e.clientX, y: e.clientY };
    const rect = el.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      const el = containerRef.current;
      const targetNode = e.target as HTMLElement | null;
      const isLabelOrDouble =
        e.detail >= 2 || Boolean(targetNode?.closest('[data-testid^="bucket-label-"]')) ||
        Boolean(targetNode?.closest('.board-shape') && !targetNode.closest('[data-resize-handle], [data-arrow-endpoint]')) ||
        Boolean(targetNode?.closest('.board-text') && !targetNode.closest('[data-text-resize]'));
      if (el && el.setPointerCapture && !isLabelOrDouble) {
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic pointer events in tests may not have an active pointerId
        }
      }

      const pt = toLocal(e);
      const pointers = pointersRef.current;
      pointers.set(e.pointerId, pt);

      const state = store.getState();
      const canView = state.role === 'trainer' || state.toolAccess.view;
      const canDraw = state.role === 'trainer' || state.toolAccess.draw;

      // Two-touch gesture begins: commit any single-finger stroke in progress
      if (pointers.size === 2) {
        finishActiveStroke();
        isPanningRef.current = false;
        if (canView) {
          viewSync?.notifyLocalGestureStart();
        }
        return;
      }

      if (pointers.size > 2) return;

      const wantsPan = e.button === 1 || state.tool === 'hand' || spaceHeldRef.current;

      if (wantsPan) {
        if (canView) {
          isPanningRef.current = true;
          viewSync?.notifyLocalGestureStart();
        }
        return;
      }

      if ((state.tool === 'pen' || state.tool === 'highlighter') && e.button === 0 && canDraw) {
        const worldPt = screenToWorld(state.camera, pt.x, pt.y);
        const pdfHit = [...state.objects]
          .filter((o): o is PdfObj => o.kind === 'pdf' && worldPt.x >= o.x && worldPt.x <= o.x + o.w && worldPt.y >= o.y && worldPt.y <= o.y + o.h)
          .sort((a, b) => b.z - a.z)[0];
        const anchorCtx = pdfHit
          ? { anchor: { objectId: pdfHit.id, page: pdfHit.currentPage ?? pdfHit.page }, x: pdfHit.x, y: pdfHit.y, w: Math.max(1, pdfHit.w), h: Math.max(1, pdfHit.h) }
          : null;
        activeAnchorRef.current = anchorCtx;
        const sx = anchorCtx ? (worldPt.x - anchorCtx.x) / anchorCtx.w : worldPt.x;
        const sy = anchorCtx ? (worldPt.y - anchorCtx.y) / anchorCtx.h : worldPt.y;
        const id = crypto.randomUUID();
        const highlighting = state.tool === 'highlighter';
        const worldWidth = Math.max(0.5, state.penWidthPx * (highlighting ? 6 : 1) / state.camera.scale);
        const strokeWidth = anchorCtx ? worldWidth / anchorCtx.w : worldWidth;
        const color = highlighting ? state.highlighterColor : state.penColor;
        activeStrokeIdRef.current = id;
        rawStroke.current = [sx, sy];
        cleanStroke.current = null;
        pendingStrokePtsRef.current = [sx, sy];

        state.beginLiveStroke(id, color, strokeWidth, state.role, [sx, sy], highlighting ? 'highlighter' : 'pen', anchorCtx?.anchor);
        send?.(state.role, 'stroke_begin', {
          id,
          color,
          width: strokeWidth,
          tool: highlighting ? 'highlighter' : 'pen',
          ...(anchorCtx ? { anchor: anchorCtx.anchor } : {}),
        });
        scheduleStrokeBatch();
        if (!highlighting && !anchorCtx) scheduleSnap();
        return;
      }

      if (state.tool === 'eraser' && e.button === 0 && state.role === 'trainer') {
        const worldPt = screenToWorld(state.camera, pt.x, pt.y);
        const pdfHit = [...state.objects]
          .filter((o): o is PdfObj => o.kind === 'pdf' && worldPt.x >= o.x && worldPt.x <= o.x + o.w && worldPt.y >= o.y && worldPt.y <= o.y + o.h)
          .sort((a, b) => b.z - a.z)[0];
        eraserAnchorRef.current = pdfHit
          ? { anchor: { objectId: pdfHit.id, page: pdfHit.currentPage ?? pdfHit.page }, x: pdfHit.x, y: pdfHit.y, w: Math.max(1, pdfHit.w), h: Math.max(1, pdfHit.h) }
          : null;
        isErasingRef.current = true;
        state.setEraserPath([worldPt.x, worldPt.y]);
        return;
      }

      if (state.tool === 'select' && e.button === 0) {
        const canSelect = state.role === 'trainer' || state.toolAccess.select;
        const canDrag = state.role === 'trainer' || state.toolAccess.drag;
        if (!canSelect) return;

        const targetEl = e.target as HTMLElement | null;
        const endpoint = targetEl?.closest<HTMLElement>('[data-arrow-endpoint]');
        if (endpoint && state.role === 'trainer') {
          const object = state.replica.getObject(endpoint.dataset['arrowId'] ?? '');
          if (object?.kind === 'arrow') {
            const index = Number(endpoint.dataset['arrowEndpoint']);
            const ends = arrowEndpoints(object);
            arrowDrag.current = { original: { ...object }, index, fixed: ends[index === 0 ? 1 : 0]!, patch: arrowFromEndpoints(...ends), lastSent: 0, moved: false };
          }
          return;
        }
        const resizeEl = targetEl?.closest('[data-resize-handle], [data-text-resize]') as HTMLElement | null;
        if (resizeEl && state.role === 'trainer') {
          const objId = resizeEl.getAttribute('data-resize-handle') ?? resizeEl.getAttribute('data-text-resize');
          const obj = objId ? state.replica.getObject(objId) : undefined;
          if (obj) {
            const worldPt = screenToWorld(state.camera, pt.x, pt.y);
            state.setSelection([obj.id]);
            activeResizeRef.current = {
              id: obj.id,
              kind: obj.kind,
              x: obj.x,
              y: obj.y,
              startW: obj.w,
              startH: obj.h,
              startWorldX: worldPt.x,
              startWorldY: worldPt.y,
              curW: obj.w,
              curH: obj.h,
              lastSentAt: 0,
              resized: false,
            };
          }
          return;
        }

        const objEl = targetEl?.closest('[data-object-id]') as HTMLElement | null;
        if (objEl) {
          const objId = objEl.getAttribute('data-object-id');
          const obj = objId ? state.replica.getObject(objId) : undefined;
          if (obj) {
            state.setSelection([obj.id]);
            // Bring selected object to front (trainer only)
            if (state.role === 'trainer' && send) {
              const maxZ = state.objects.reduce((m, o) => Math.max(m, o.z), 0);
              if (obj.z < maxZ) {
                sendObjectUpdate(store, obj.id, { z: maxZ + 1 }, send);
              }
            }
            if (canDrag) {
              const worldPt = screenToWorld(state.camera, pt.x, pt.y);
              let startX = obj.x;
              let startY = obj.y;
              let effW = obj.w;
              let effH = obj.h;
              if (obj.bucketId) {
                const parentBucket = state.objects.find(
                  (o): o is BucketObj => o.kind === 'bucket' && o.id === obj.bucketId,
                );
                if (parentBucket) {
                  const contained = state.objects.filter(
                    (o) => o.kind !== 'bucket' && o.bucketId === parentBucket.id,
                  );
                  const layout = computeBucketLayout(parentBucket, contained);
                  const pl = layout.placements.find((p) => p.id === obj.id);
                  if (pl) {
                    startX = pl.x;
                    startY = pl.y;
                    effW = pl.w;
                    effH = pl.h;
                  }
                }
              }
              activeDragRef.current = {
                id: obj.id,
                kind: obj.kind,
                startX,
                startY,
                origX: obj.x,
                origY: obj.y,
                origBucketId: obj.bucketId ?? null,
                currentBucketId: obj.bucketId ?? null,
                w: effW,
                h: effH,
                startWorldX: worldPt.x,
                startWorldY: worldPt.y,
                curX: startX,
                curY: startY,
                lastSentAt: 0,
                moved: false,
              };
            }
          }
          return;
        }

        // Clicked empty space -> clear selection
        state.setSelection([]);
      }
    },
    [store, containerRef, viewSync, send, finishActiveStroke, scheduleStrokeBatch, scheduleSnap],
  );

  const onPointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      const pointers = pointersRef.current;
      const prev = pointers.get(e.pointerId);
      if (!prev) return;

      const next = toLocal(e);
      const state = store.getState();
      const canView = state.role === 'trainer' || state.toolAccess.view;
      const canDraw = state.role === 'trainer' || state.toolAccess.draw;

      if (pointers.size === 2) {
        const prevPair = getTwoPointers(pointers);
        pointers.set(e.pointerId, next);
        const nextPair = getTwoPointers(pointers);

        if (prevPair && nextPair && canView) {
          const [p1, p2] = prevPair;
          const [n1, n2] = nextPair;
          const prevMidX = (p1.x + p2.x) * 0.5;
          const prevMidY = (p1.y + p2.y) * 0.5;
          const nextMidX = (n1.x + n2.x) * 0.5;
          const nextMidY = (n1.y + n2.y) * 0.5;

          const prevDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          const nextDist = Math.hypot(n2.x - n1.x, n2.y - n1.y);

          state.panBy(nextMidX - prevMidX, nextMidY - prevMidY);
          if (prevDist > 1 && nextDist > 1) {
            state.zoomAt(nextMidX, nextMidY, nextDist / prevDist);
          }
          viewSync?.notifyLocalGestureMove();
        }
        return;
      }

      pointers.set(e.pointerId, next);

      if (isPanningRef.current && canView) {
        state.panBy(next.x - prev.x, next.y - prev.y);
        viewSync?.notifyLocalGestureMove();
        return;
      }

      if (isErasingRef.current && state.role === 'trainer') {
        const worldPt = screenToWorld(state.camera, next.x, next.y);
        if (state.eraserPath.length) state.setEraserPath([...state.eraserPath, worldPt.x, worldPt.y]);
        return;
      }

      const drag = activeDragRef.current;
      const endpoint = arrowDrag.current;
      if (endpoint && state.role === 'trainer') {
        const world = screenToWorld(state.camera, next.x, next.y);
        const end = e.shiftKey ? constrainLine(endpoint.fixed, world, Math.PI / 4) : world;
        endpoint.patch = endpoint.index === 0 ? arrowFromEndpoints(end, endpoint.fixed) : arrowFromEndpoints(endpoint.fixed, end);
        endpoint.moved = true;
        if (send && Date.now() - endpoint.lastSent >= OBJECT_UPDATE_THROTTLE_MS) {
          endpoint.lastSent = Date.now(); sendObjectUpdate(store, endpoint.original.id, endpoint.patch, send);
        } else state.previewObjectUpdate(endpoint.original.id, endpoint.patch);
        return;
      }
      if (drag) {
        const worldPt = screenToWorld(state.camera, next.x, next.y);
        const dx = worldPt.x - drag.startWorldX;
        const dy = worldPt.y - drag.startWorldY;
        let nextX = drag.startX + dx;
        let nextY = drag.startY + dy;

        if (drag.kind === 'bucket') {
          const buckets = state.objects.filter((o): o is BucketObj => o.kind === 'bucket');
          const clamped = clampBucketMove(
            drag.id,
            nextX,
            nextY,
            drag.w,
            drag.h,
            drag.curX,
            drag.curY,
            buckets,
          );
          nextX = clamped.x;
          nextY = clamped.y;
        }

        drag.curX = nextX;
        drag.curY = nextY;
        drag.moved = true;

        const patch: Record<string, unknown> = { x: nextX, y: nextY };
        let collectionChanged = false;
        if (drag.kind !== 'bucket') {
          const buckets = state.objects.filter((o): o is BucketObj => o.kind === 'bucket');
          const target = findCollectionBucket({ x: nextX, y: nextY, w: drag.w, h: drag.h }, buckets);
          const bucketId = target?.id ?? null;
          collectionChanged = bucketId !== drag.currentBucketId;
          drag.currentBucketId = bucketId;
          patch['bucketId'] = bucketId;
        }

        const now = Date.now();
        if (send && (collectionChanged || now - drag.lastSentAt >= OBJECT_UPDATE_THROTTLE_MS)) {
          drag.lastSentAt = now;
          sendObjectUpdate(store, drag.id, patch, send);
        } else {
          state.previewObjectUpdate(drag.id, patch);
        }
        return;
      }

      const resize = activeResizeRef.current;
      if (resize && state.role === 'trainer') {
        const worldPt = screenToWorld(state.camera, next.x, next.y);
        const dx = worldPt.x - resize.startWorldX;
        const dy = worldPt.y - resize.startWorldY;
        let nextW = resize.kind === 'text'
          ? Math.max(40 / state.camera.scale, resize.startW + dx)
          : Math.max(60, resize.startW + dx);
        const textDom = resize.kind === 'text'
          ? containerRef.current?.querySelector<HTMLElement>(`[data-testid="text-obj-${resize.id}"]`)
          : null;
        let nextH = resize.kind === 'text'
          ? Math.max(24, textDom?.offsetHeight ?? resize.startH)
          : Math.max(48, resize.startH + dy);

        if (resize.kind === 'bucket') {
          const buckets = state.objects.filter((o): o is BucketObj => o.kind === 'bucket');
          const clamped = clampBucketResize(
            resize.id,
            resize.x,
            resize.y,
            nextW,
            nextH,
            120,
            100,
            buckets,
          );
          nextW = clamped.w;
          nextH = clamped.h;
        }

        resize.curW = nextW;
        resize.curH = nextH;
        resize.resized = true;

        const patch = { w: nextW, h: nextH };
        const now = Date.now();
        if (send && now - resize.lastSentAt >= OBJECT_UPDATE_THROTTLE_MS) {
          resize.lastSentAt = now;
          sendObjectUpdate(store, resize.id, patch, send);
        } else {
          state.previewObjectUpdate(resize.id, patch);
        }
        return;
      }

      const activeId = activeStrokeIdRef.current;
      if (activeId && canDraw) {
        const worldPt = screenToWorld(state.camera, next.x, next.y);
        const live = state.liveStrokes[activeId];
        if (!live) return;
        const anchorCtx = activeAnchorRef.current;
        const sx = anchorCtx ? (worldPt.x - anchorCtx.x) / anchorCtx.w : worldPt.x;
        const sy = anchorCtx ? (worldPt.y - anchorCtx.y) / anchorCtx.h : worldPt.y;
        const minDistSq = anchorCtx ? 0.25 / (anchorCtx.w * anchorCtx.w) : 0.25;
        if (live.pts.length >= 2) {
          const lx = live.pts[live.pts.length - 2] ?? 0;
          const ly = live.pts[live.pts.length - 1] ?? 0;
          if ((sx - lx) ** 2 + (sy - ly) ** 2 < minDistSq) return;
        }
        cancelSnap();
        rawStroke.current.push(sx, sy);
        cleanStroke.current = null;
        if (e.shiftKey && live.tool === 'pen' && !anchorCtx) {
          const start = { x: rawStroke.current[0]!, y: rawStroke.current[1]! };
          const end = constrainLine(start, worldPt);
          cleanStroke.current = [start.x, start.y, end.x, end.y];
          state.replaceLiveStrokePoints(activeId, cleanStroke.current);
          pendingStrokePtsRef.current.push(end.x, end.y);
        } else {
          state.replaceLiveStrokePoints(activeId, [...rawStroke.current]);
          pendingStrokePtsRef.current.push(sx, sy);
          if (live.tool === 'pen' && !anchorCtx) scheduleSnap();
        }
        scheduleStrokeBatch();
      }
    },
    [store, containerRef, viewSync, send, scheduleStrokeBatch, cancelSnap, scheduleSnap],
  );

  const finishPointer = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      const pointers = pointersRef.current;
      pointers.delete(e.pointerId);

      const el = containerRef.current;
      if (el && el.releasePointerCapture) {
        try {
          if (el.hasPointerCapture(e.pointerId)) {
            el.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore synthetic pointer release errors
        }
      }

      if (activeStrokeIdRef.current && pointers.size === 0) {
        finishActiveStroke();
      }
      if (isPanningRef.current && pointers.size === 0) {
        isPanningRef.current = false;
        viewSync?.notifyLocalGestureEnd();
      }

      if (isErasingRef.current && pointers.size === 0) {
        isErasingRef.current = false;
        const eraserAnchor = eraserAnchorRef.current;
        eraserAnchorRef.current = null;
        const state = store.getState();
        state.setEraserPath([]);
        if (send && state.eraserPath.length && e.type === 'pointerup') {
          const point = toLocal(e);
          const world = screenToWorld(state.camera, point.x, point.y);
          const worldPath = [...state.eraserPath, world.x, world.y];
          const worldRadius = state.eraserSizePx / (2 * state.camera.scale);
          if (eraserAnchor) {
            const normPath: number[] = [];
            for (let i = 0; i < worldPath.length; i += 2) {
              normPath.push(
                (worldPath[i]! - eraserAnchor.x) / eraserAnchor.w,
                (worldPath[i + 1]! - eraserAnchor.y) / eraserAnchor.h,
              );
            }
            const targetStrokes = state.strokes.filter(
              (s) => s.anchor?.objectId === eraserAnchor.anchor.objectId && s.anchor?.page === eraserAnchor.anchor.page,
            );
            sendStrokeEdit(store, clipStrokes(normPath, targetStrokes, worldRadius / eraserAnchor.w), send);
          } else {
            const boardStrokes = state.strokes.filter((s) => !s.anchor);
            sendStrokeEdit(store, clipStrokes(worldPath, boardStrokes, worldRadius), send);
          }
        }
      }

      const drag = activeDragRef.current;
      if (drag && pointers.size === 0) {
        activeDragRef.current = null;
        if (drag.moved && send) {
          const state = store.getState();
          const buckets = state.objects.filter((o): o is BucketObj => o.kind === 'bucket');
          let nextBucketId: string | null | undefined = undefined;
          if (drag.kind !== 'bucket') {
            nextBucketId = drag.currentBucketId;
            if (e.type === 'pointerup') {
              const point = toLocal(e);
              const world = screenToWorld(state.camera, point.x, point.y);
              drag.curX = drag.startX + world.x - drag.startWorldX;
              drag.curY = drag.startY + world.y - drag.startWorldY;
              nextBucketId = findCollectionBucket({ x: drag.curX, y: drag.curY, w: drag.w, h: drag.h }, buckets)?.id ?? null;
            }
          }
          const finalPatch: Record<string, unknown> = {
            x: drag.curX,
            y: drag.curY,
            ...(nextBucketId !== undefined ? { bucketId: nextBucketId } : {}),
          };
          const updated = sendObjectUpdate(store, drag.id, finalPatch, send);
          if (state.role === 'trainer' && updated) {
            state.history.push({
              kind: 'object_update',
              id: drag.id,
              expectedRev: updated.rev + 1,
              beforePatch: {
                x: drag.origX,
                y: drag.origY,
                ...(drag.kind !== 'bucket' ? { bucketId: drag.origBucketId } : {}),
              },
              afterPatch: finalPatch,
            });
            state.syncHistoryCounts();
          }
        }
      }

      const resize = activeResizeRef.current;
      if (resize && pointers.size === 0) {
        activeResizeRef.current = null;
        if (resize.resized && send) {
          const state = store.getState();
          const finalPatch = { w: resize.curW, h: resize.curH };
          const updated = sendObjectUpdate(store, resize.id, finalPatch, send);
          if (state.role === 'trainer' && updated) {
            state.history.push({
              kind: 'object_update',
              id: resize.id,
              expectedRev: updated.rev + 1,
              beforePatch: { w: resize.startW, h: resize.startH },
              afterPatch: finalPatch,
            });
            state.syncHistoryCounts();
          }
        }
      }
      const endpoint = arrowDrag.current;
      if (endpoint && pointers.size === 0) {
        arrowDrag.current = null;
        if (endpoint.moved && send) {
          const state = store.getState();
          const updated = sendObjectUpdate(store, endpoint.original.id, endpoint.patch, send);
          if (updated) {
            const { x, y, w, h, dir } = endpoint.original;
            state.history.push({ kind: 'object_update', id: updated.id, expectedRev: updated.rev + 1,
              beforePatch: { x, y, w, h, dir }, afterPatch: endpoint.patch });
            state.syncHistoryCounts();
          }
        }
      }
    },
    [containerRef, viewSync, finishActiveStroke, store, send],
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: finishPointer,
    onPointerCancel: finishPointer,
  };
}
