import React from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { ViewRect } from '@live-session-studio/protocol';
import type { BoardState, ViewportSize } from './boardStore';

export interface LearnerFrameOverlayProps {
  store: StoreApi<BoardState>;
  learnerViewport?: ViewportSize;
}

export const LEARNER_LOW_SCALE_THRESHOLD = 0.35;
const frameCopy = { learnerView: 'Learner view', lowZoom: 'Low zoom (< 0.35×)' };

export const LearnerFrameOverlay: React.FC<LearnerFrameOverlayProps> = ({
  store,
  learnerViewport = { width: 844, height: 390 },
}) => {
  const [learnerView, setLearnerView] = React.useState<ViewRect | null>(
    () => store.getState().learnerView,
  );
  React.useEffect(() => {
    setLearnerView(store.getState().learnerView);
    return store.subscribe((state, prev) => {
      if (state.learnerView !== prev.learnerView) {
        setLearnerView(state.learnerView);
      }
    });
  }, [store]);

  if (!learnerView) return null;

  const left = learnerView.cx - learnerView.w * 0.5;
  const top = learnerView.cy - learnerView.h * 0.5;
  const effectiveScale = Math.min(
    learnerViewport.width / Math.max(1e-6, learnerView.w),
    learnerViewport.height / Math.max(1e-6, learnerView.h),
  );
  const isLowScale = effectiveScale < LEARNER_LOW_SCALE_THRESHOLD;

  return (
    <div
      data-testid="learner-frame-overlay"
      style={{
        position: 'absolute',
        left: `${left}px`,
        top: `${top}px`,
        width: `${learnerView.w}px`,
        height: `${learnerView.h}px`,
        border: 'calc(2px * var(--board-inverse-scale, 1)) dashed rgba(56, 189, 248, 0.85)',
        backgroundColor: 'rgba(56, 189, 248, 0.04)',
        pointerEvents: 'none',
        boxSizing: 'border-box',
        zIndex: 50,
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 'calc(-24px * var(--board-inverse-scale, 1))',
          transformOrigin: '0 100%',
          transform: 'scale(var(--board-inverse-scale, 1))',
          whiteSpace: 'nowrap',
        }}
        className="flex items-center gap-1.5"
      >
        <span className="px-1.5 py-0.5 rounded bg-sky-600/90 text-white text-[10px] font-medium shadow">
          {frameCopy.learnerView} ({effectiveScale.toFixed(2)}×)
        </span>
        {isLowScale && (
          <span
            data-testid="learner-low-scale-warning"
            className="px-1.5 py-0.5 rounded bg-amber-600 text-white text-[10px] font-semibold shadow"
          >
            {frameCopy.lowZoom}
          </span>
        )}
      </div>
    </div>
  );
};
