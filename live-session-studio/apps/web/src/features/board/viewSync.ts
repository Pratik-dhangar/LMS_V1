import type { StoreApi } from 'zustand/vanilla';
import type {
  ProtocolMessage,
  Role,
  ViewRect,
  ViewUpdatePayload,
} from '@live-session-studio/protocol';
import type { BoardState } from './boardStore';
import { fit, toView } from './camera';
import { animateCamera } from './viewAnimation';
import type { RelayPayloadMap, RelayableMessageType } from './loopbackRelay';

export const VIEW_THROTTLE_MS = 33; // ~30 updates/sec
export const ACTIVE_GESTURE_TIMEOUT_MS = 150;

export type SendRelayFn = <K extends RelayableMessageType>(
  from: Role,
  type: K,
  payload: RelayPayloadMap[K],
  ts?: number,
) => void;

export interface ViewSyncOptions {
  store: StoreApi<BoardState>;
  role: Role;
  send: SendRelayFn;
  now?: () => number;
}

interface PendingRemoteView {
  view: ViewRect;
  vc: number;
  from: Role;
}

function roleRank(role: Role): number {
  return role === 'trainer' ? 2 : 1;
}

export class ViewSyncController {
  private readonly store: StoreApi<BoardState>;
  private readonly role: Role;
  private readonly send: SendRelayFn;
  private readonly now: () => number;

  private vc = 0;
  private highestRemoteVcSeen = 0;
  private isGesturing = false;
  private lastLocalGestureEventAt = -Infinity;
  private lastLocalGestureEndedAt = -Infinity;
  private lastSentAt = -Infinity;
  private trailingTimer: ReturnType<typeof setTimeout> | null = null;
  private isApplyingRemote = false;
  private pendingRemoteView: PendingRemoteView | null = null;

  private viewInfoTimer: ReturnType<typeof setTimeout> | null = null;
  private lastViewInfoSentAt = -Infinity;
  private cancelAnimation: (() => void) | null = null;
  private animationTarget: ViewRect | null = null;

  getProgrammaticView(): ViewRect | null { return this.animationTarget; }

  finishProgrammaticView(): void {
    if (this.animationTarget) this.animateToView(this.animationTarget, 0);
  }

  constructor(options: ViewSyncOptions) {
    this.store = options.store;
    this.role = options.role;
    this.send = options.send;
    this.now = options.now ?? (() => Date.now());
  }

  getViewClock(): number {
    return this.vc;
  }

  private isLocalGestureActive(): boolean {
    if (this.isGesturing) return true;
    return this.now() - this.lastLocalGestureEventAt < ACTIVE_GESTURE_TIMEOUT_MS &&
      this.lastLocalGestureEndedAt < this.lastLocalGestureEventAt;
  }

  private isRemoteNewer(remoteVc: number, remoteFrom: Role, localVc: number): boolean {
    if (remoteVc > localVc) return true;
    if (remoteVc < localVc) return false;
    return roleRank(remoteFrom) > roleRank(this.role);
  }

  /** Called by pointer/wheel router when a local pan/zoom gesture starts. */
  notifyLocalGestureStart(): void {
    this.cancelAnimation?.();
    this.cancelAnimation = null;
    this.animationTarget = null;
    if (!this.isGesturing) {
      this.vc = Math.max(this.vc, this.highestRemoteVcSeen) + 1;
    }
    this.isGesturing = true;
    this.lastLocalGestureEventAt = this.now();
    if (this.role === 'learner' && this.store.getState().toolAccess.view) {
      this.store.getState().setLearnerMovedAway(true);
    }
    this.scheduleViewUpdate();
  }

  /** Called during continuous pan/zoom gestures. */
  notifyLocalGestureMove(): void {
    if (!this.isGesturing) {
      this.vc = Math.max(this.vc, this.highestRemoteVcSeen) + 1;
    }
    this.isGesturing = true;
    this.lastLocalGestureEventAt = this.now();
    if (this.role === 'learner' && this.store.getState().toolAccess.view) {
      this.store.getState().setLearnerMovedAway(true);
    }
    this.scheduleViewUpdate();
  }

  /** Called when a local pan/zoom gesture ends (pointerup or wheel idle). */
  notifyLocalGestureEnd(_useLastEventTs = false): void {
    if (!this.isGesturing && this.vc === 0) {
      this.vc = Math.max(this.vc, this.highestRemoteVcSeen) + 1;
    }
    const endTs = this.now();
    this.isGesturing = false;
    this.lastLocalGestureEndedAt = endTs;

    if (this.trailingTimer !== null) {
      clearTimeout(this.trailingTimer);
      this.trailingTimer = null;
    }

    // If a remote update arrived during the active gesture with higher (vc, rank),
    // apply it instead of sending our own view. Otherwise discard it and send our final view.
    const pending = this.pendingRemoteView;
    this.pendingRemoteView = null;
    if (pending && this.isRemoteNewer(pending.vc, pending.from, this.vc)) {
      this.applyRemoteViewInternal(pending.view);
      if (this.role === 'learner') {
        this.store.getState().setLearnerMovedAway(false);
        this.notifyLearnerViewChanged();
      }
      return;
    }

    this.emitViewUpdateNow();
  }

  /** Adopt a snapshot's view and Lamport view clock on initial join or reconnect. */
  applySnapshotView(view: ViewRect): void {
    const snapVc = typeof view.vc === 'number' ? view.vc : 0;
    this.vc = Math.max(this.vc, snapVc);
    this.highestRemoteVcSeen = Math.max(this.highestRemoteVcSeen, snapVc);
    this.pendingRemoteView = null;
    this.applyRemoteViewInternal(view);
  }

  /** Called whenever a local view_info should be emitted (learner always emits its visible rect). */
  notifyLearnerViewChanged(): void {
    if (this.role !== 'learner') return;
    const t = this.now();
    if (t - this.lastViewInfoSentAt >= VIEW_THROTTLE_MS) {
      this.emitViewInfoNow();
      return;
    }
    if (this.viewInfoTimer === null) {
      const wait = Math.max(1, VIEW_THROTTLE_MS - (t - this.lastViewInfoSentAt));
      this.viewInfoTimer = setTimeout(() => {
        this.viewInfoTimer = null;
        this.emitViewInfoNow();
      }, wait);
    }
  }

  /** Re-applies the last received trainer view on the learner board. */
  backToTrainerView(): void {
    if (this.role !== 'learner') return;
    const state = this.store.getState();
    const lastView = state.lastTrainerView;
    if (!lastView) return;
    this.applyRemoteViewInternal(lastView);
    state.setLearnerMovedAway(false);
    this.emitViewInfoNow();
  }

  /** Shared by presets, match view and the future PDF Fit page action. */
  animateToView(view: ViewRect, duration = 250, force = false): void {
    this.cancelAnimation?.();
    if (this.trailingTimer !== null) clearTimeout(this.trailingTimer);
    this.trailingTimer = null;
    this.pendingRemoteView = null;
    this.isGesturing = false;
    this.vc = Math.max(this.vc, this.highestRemoteVcSeen) + 1;
    const { viewport } = this.store.getState();
    this.animationTarget = view;
    this.cancelAnimation = animateCamera(this.store, fit(view, viewport.width, viewport.height), duration, () => {
      this.animationTarget = null;
      const state = this.store.getState();
      this.send(this.role, 'view_update', {
        ...toView(state.camera, state.viewport.width, state.viewport.height),
        vc: this.vc, smooth: true, ...(force ? { force: true } : {}),
      });
      this.notifyLearnerViewChanged();
    });
  }

  /** Handle an incoming protocol message from the peer. */
  handleIncoming(msg: ProtocolMessage): void {
    const state = this.store.getState();

    if (msg.type === 'tool_access') {
      const nextAccess = msg.payload;
      state.setToolAccess(nextAccess);
      if (this.role === 'learner' && !nextAccess.view && state.lastTrainerView) {
        this.applyRemoteViewInternal(state.lastTrainerView);
        state.setLearnerMovedAway(false);
        this.emitViewInfoNow();
      }
      return;
    }

    if (msg.type === 'ephemeral') {
      if (msg.payload.topic === 'bring_view' && this.role === 'learner') {
        const view = msg.payload.data as unknown as ViewRect;
        state.setLastTrainerView(view);
        this.pendingRemoteView = null;
        this.isGesturing = false;
        this.applyRemoteViewInternal(view);
        state.setLearnerMovedAway(false);
        this.emitViewInfoNow();
        return;
      }
      if (msg.payload.topic === 'view_info' && this.role === 'trainer') {
        const d = msg.payload.data;
        if (
          typeof d['cx'] === 'number' &&
          typeof d['cy'] === 'number' &&
          typeof d['w'] === 'number' &&
          typeof d['h'] === 'number'
        ) {
          state.setLearnerView({
            cx: d['cx'],
            cy: d['cy'],
            w: d['w'],
            h: d['h'],
          });
        }
      }
      return;
    }

    if (msg.type === 'snapshot') {
      this.applySnapshotView(msg.payload.view);
      if (this.role === 'learner') {
        if (!state.lastTrainerView) state.setLastTrainerView(msg.payload.view);
        state.setLearnerMovedAway(false);
        this.notifyLearnerViewChanged();
      }
      return;
    }

    if (msg.type === 'view_update') {
      const view: ViewUpdatePayload = msg.payload;
      const remoteVc = typeof view.vc === 'number' ? view.vc : 0;
      const fromRole: Role = msg.from ?? (this.role === 'trainer' ? 'learner' : 'trainer');
      if (remoteVc > this.highestRemoteVcSeen) {
        this.highestRemoteVcSeen = remoteVc;
      }
      if (view.force && this.role === 'learner' && msg.from === 'trainer') {
        this.vc = Math.max(this.vc, remoteVc);
        this.pendingRemoteView = null;
        this.isGesturing = false;
        if (this.trailingTimer !== null) clearTimeout(this.trailingTimer);
        this.trailingTimer = null;
        state.setLastTrainerView(view);
        state.setLearnerMovedAway(false);
        state.setToastMessage('Your trainer brought you to their view.');
        this.applyRemoteViewInternal(view, 300);
        return;
      }

      if (this.role === 'learner') {
        state.setLastTrainerView(view);
        // Follow mode: learner never sends view_update and applies every trainer update
        if (!state.toolAccess.view) {
          this.applyRemoteViewInternal(view);
          state.setLearnerMovedAway(false);
          this.notifyLearnerViewChanged();
          return;
        }
      }

      // Active local gesture: store as pendingRemoteView (keep only the newest by (vc, rank))
      if (this.isLocalGestureActive()) {
        if (
          !this.pendingRemoteView ||
          remoteVc > this.pendingRemoteView.vc ||
          (remoteVc === this.pendingRemoteView.vc &&
            (fromRole === this.pendingRemoteView.from ||
              roleRank(fromRole) > roleRank(this.pendingRemoteView.from)))
        ) {
          this.pendingRemoteView = { view, vc: remoteVc, from: fromRole };
        }
        return;
      }

      // Last gesture wins: compare (remote.vc, rank(remote.from)) vs (local.vc, rank(local.role))
      if (!this.isRemoteNewer(remoteVc, fromRole, this.vc)) {
        return;
      }

      this.applyRemoteViewInternal(view);
      if (this.role === 'learner') {
        state.setLearnerMovedAway(false);
        this.notifyLearnerViewChanged();
      }
    }
  }

  dispose(): void {
    this.cancelAnimation?.();
    if (this.trailingTimer !== null) {
      clearTimeout(this.trailingTimer);
      this.trailingTimer = null;
    }
    if (this.viewInfoTimer !== null) {
      clearTimeout(this.viewInfoTimer);
      this.viewInfoTimer = null;
    }
  }

  private applyRemoteViewInternal(view: ViewUpdatePayload, duration = 250): void {
    this.cancelAnimation?.();
    this.animationTarget = null;
    if (view.smooth) {
      const { viewport } = this.store.getState();
      this.cancelAnimation = animateCamera(this.store, fit(view, viewport.width, viewport.height), duration, () => this.notifyLearnerViewChanged());
      return;
    }
    this.isApplyingRemote = true;
    try {
      this.store.getState().fitView(view);
    } finally {
      this.isApplyingRemote = false;
    }
  }

  private scheduleViewUpdate(): void {
    if (this.isApplyingRemote) return;
    const state = this.store.getState();
    if (this.role === 'learner' && !state.toolAccess.view) return;

    const t = this.now();
    if (t - this.lastSentAt >= VIEW_THROTTLE_MS) {
      this.emitViewUpdateNow();
      return;
    }

    if (this.trailingTimer === null) {
      const wait = Math.max(1, VIEW_THROTTLE_MS - (t - this.lastSentAt));
      this.trailingTimer = setTimeout(() => {
        this.trailingTimer = null;
        this.emitViewUpdateNow();
      }, wait);
    }
  }

  private emitViewUpdateNow(): void {
    if (this.isApplyingRemote) return;
    const state = this.store.getState();
    if (this.role === 'learner' && !state.toolAccess.view) return;
    if (state.viewport.width <= 0 || state.viewport.height <= 0) return;

    const view: ViewUpdatePayload = {
      ...toView(state.camera, state.viewport.width, state.viewport.height),
      vc: this.vc,
    };
    this.lastSentAt = this.now();
    this.send(this.role, 'view_update', view);
    if (this.role === 'learner') {
      this.emitViewInfoNow();
    }
  }

  private emitViewInfoNow(): void {
    if (this.role !== 'learner') return;
    const state = this.store.getState();
    if (state.viewport.width <= 0 || state.viewport.height <= 0) return;
    const view = toView(state.camera, state.viewport.width, state.viewport.height);
    this.lastViewInfoSentAt = this.now();
    this.send('learner', 'ephemeral', {
      topic: 'view_info',
      data: { cx: view.cx, cy: view.cy, w: view.w, h: view.h },
    });
  }
}
