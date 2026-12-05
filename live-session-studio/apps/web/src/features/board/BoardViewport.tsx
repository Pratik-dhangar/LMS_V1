import React from 'react';
import { Toast } from '../../ui/Toast';
import type { StoreApi } from 'zustand/vanilla';
import type { BoardState } from './boardStore';
import { ObjectLayer } from './ObjectLayer';
import { StrokeCanvas } from './StrokeCanvas';
import { usePointerRouter } from './usePointerRouter';
import { useTeachingPointer } from './TeachingPointer';
import type { SendRelayFn, ViewSyncController } from './viewSync';

export interface BoardViewportProps {
  store: StoreApi<BoardState>;
  className?: string;
  testId?: string;
  viewSync?: ViewSyncController;
  send?: SendRelayFn;
  showWorldGrid?: boolean;
}

export const BoardViewport: React.FC<BoardViewportProps> = ({
  store,
  className = '',
  testId = 'board-viewport',
  viewSync,
  send,
  showWorldGrid = true,
}) => {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const objectLayerRef = React.useRef<HTMLDivElement | null>(null);
  const pointerHandlers = usePointerRouter(store, containerRef, { viewSync, send });
  const teaching = useTeachingPointer(store, containerRef, send);
  const [toast, setToast] = React.useState<string | null>(() => store.getState().toastMessage);

  // Match view uses a centred viewport with the peer's aspect ratio. Letterboxing
  // preserves the exact world rectangle without stretching shapes or images.
  React.useLayoutEffect(() => {
    const element = containerRef.current, parent = element?.parentElement;
    if (!element || !parent) return;
    const base = getComputedStyle(element);
    const inset = parseFloat(base.left) || 0;
    const border = (parseFloat(base.borderLeftWidth) || 0) + (parseFloat(base.borderRightWidth) || 0);
    const layout = () => {
      const aspect = store.getState().viewAspect;
      if (aspect === null) {
        for (const key of ['width', 'height', 'left', 'top', 'right', 'bottom']) element.style.removeProperty(key);
      } else {
        const availableW = parent.clientWidth - inset * 2 - border;
        const availableH = parent.clientHeight - inset * 2 - border;
        const width = Math.min(availableW, availableH * aspect), height = width / aspect;
        Object.assign(element.style, { width: `${width + border}px`, height: `${height + border}px`,
          left: `${(parent.clientWidth - width - border) / 2}px`, top: `${(parent.clientHeight - height - border) / 2}px`, right: 'auto', bottom: 'auto' });
      }
      const rect = element.getBoundingClientRect();
      store.getState().setViewport(rect.width - border, rect.height - border);
    };
    const unsubscribe = store.subscribe((state, previous) => { if (state.viewAspect !== previous.viewAspect) layout(); });
    const observer = new ResizeObserver(layout);
    observer.observe(parent);
    return () => { observer.disconnect(); unsubscribe(); };
  }, [store]);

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
      {...teaching.handlers}
    >
      <StrokeCanvas store={store} objectLayerRef={objectLayerRef} showWorldGrid={showWorldGrid} />
      <ObjectLayer
        store={store}
        layerRef={objectLayerRef}
        send={send}
      />
      {teaching.visual}
      {toast && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-50">
          <Toast message={toast} testId="board-toast" error />
        </div>
      )}
    </div>
  );
};
