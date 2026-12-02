import React from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { ViewRect } from '@live-session-studio/protocol';
import type { BoardState, ViewportSize } from './boardStore';

export interface LearnerFrameOverlayProps {
  store: StoreApi<BoardState>;
  learnerViewport?: ViewportSize;
}

export const LEARNER_LOW_SCALE_THRESHOLD = 0.35;

export const LearnerFrameOverlay: React.FC<LearnerFrameOverlayProps> = ({
  store,
  learnerViewport = { width: 844, height: 390 },
}) => {
  const [learnerView, setLearnerView] = React.useState<ViewRect | null>(
    () => store.getState().learnerView,
  );
  const [trainerScale, setTrainerScale] = React.useState<number>(
    () => store.getState().camera.scale,
  );

  React.useEffect(() => {
    setLearnerView(store.getState().learnerView);
    setTrainerScale(store.getState().camera.scale);
    return store.subscribe((state, prev) => {
      if (state.learnerView !== prev.learnerView) {
        setLearnerView(state.learnerView);
      }
      if (state.camera.scale !== prev.camera.scale) {
        setTrainerScale(state.camera.scale);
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
  const invScale = 1 / Math.max(0.1, trainerScale);

  return (
    <div
      data-testid="learner-frame-overlay"
      style={{
        position: 'absolute',
        left: `${left}px`,
        top: `${top}px`,
        width: `${learnerView.w}px`,
        height: `${learnerView.h}px`,
        border: `${2 * invScale}px dashed rgba(56, 189, 248, 0.85)`,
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
          top: `${-24 * invScale}px`,
          transformOrigin: '0 100%',
          transform: `scale(${invScale})`,
          whiteSpace: 'nowrap',
        }}
        className="flex items-center gap-1.5"
      >
        <span className="px-1.5 py-0.5 rounded bg-sky-600/90 text-white text-[10px] font-medium shadow">
          Learner View ({effectiveScale.toFixed(2)}x)
        </span>
        {isLowScale && (
          <span
            data-testid="learner-low-scale-warning"
            className="px-1.5 py-0.5 rounded bg-amber-600 text-white text-[10px] font-semibold shadow"
          >
            Low zoom (&lt; 0.35x)
          </span>
        )}
      </div>
    </div>
  );
};
