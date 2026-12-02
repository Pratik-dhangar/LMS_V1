import React from 'react';
import { Toast } from '../../ui/Toast';
import type { StoreApi } from 'zustand/vanilla';
import type { BoardState, ViewportSize } from './boardStore';
import { ObjectLayer } from './ObjectLayer';
import { StrokeCanvas } from './StrokeCanvas';
import { usePointerRouter } from './usePointerRouter';
import type { SendRelayFn, ViewSyncController } from './viewSync';

export interface BoardViewportProps {
  store: StoreApi<BoardState>;
  className?: string;
  testId?: string;
  viewSync?: ViewSyncController;
  send?: SendRelayFn;
  showLearnerOverlay?: boolean;
  showWorldGrid?: boolean;
  learnerViewport?: ViewportSize;
}

export const BoardViewport: React.FC<BoardViewportProps> = ({
  store,
  className = '',
  testId = 'board-viewport',
  viewSync,
  send,
  showLearnerOverlay = false,
  showWorldGrid = true,
  learnerViewport,
}) => {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const objectLayerRef = React.useRef<HTMLDivElement | null>(null);
  const pointerHandlers = usePointerRouter(store, containerRef, { viewSync, send });
  const [toast, setToast] = React.useState<string | null>(() => store.getState().toastMessage);

  React.useLayoutEffect(() => {
    return store.subscribe((s, prev) => {
      if (s.toastMessage !== prev.toastMessage) {
        setToast(s.toastMessage);
      }
      if (s.viewport !== prev.viewport) viewSync?.notifyLearnerViewChanged();
    });
  }, [store, viewSync]);

  React.useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => store.getState().setToastMessage(null), 3000);
    return () => clearTimeout(t);
  }, [toast, store]);

  return (
    <div
      ref={containerRef}
      data-testid={testId}
      className={`relative overflow-hidden bg-[#0c0e14] select-none ${className}`}
      style={{ touchAction: 'none' }}
      {...pointerHandlers}
    >
      <StrokeCanvas store={store} objectLayerRef={objectLayerRef} showWorldGrid={showWorldGrid} />
      <ObjectLayer
        store={store}
        layerRef={objectLayerRef}
        send={send}
        showLearnerOverlay={showLearnerOverlay}
        learnerViewport={learnerViewport}
      />
      {toast && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-50">
          <Toast message={toast} testId="board-toast" error />
        </div>
      )}
    </div>
  );
};
