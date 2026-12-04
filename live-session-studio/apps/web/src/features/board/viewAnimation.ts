import type { StoreApi } from 'zustand/vanilla';
import type { BoardState } from './boardStore';
import type { Camera } from './camera';

export const easeView = (progress: number) => 1 - (1 - progress) ** 3;

/** Owns one cancellable camera transition. Callers send only in onComplete. */
export function animateCamera(
  store: StoreApi<BoardState>, target: Camera, duration: number, onComplete: () => void = () => undefined,
): () => void {
  const from = store.getState().camera;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || duration <= 0) {
    store.getState().setCamera(target);
    onComplete();
    return () => undefined;
  }
  let frame = 0;
  let cancelled = false;
  const start = performance.now();
  const step = (now: number) => {
    if (cancelled) return;
    const progress = Math.min(1, Math.max(0, (now - start) / duration));
    const eased = easeView(progress);
    store.getState().setCamera({
      scale: from.scale + (target.scale - from.scale) * eased,
      tx: from.tx + (target.tx - from.tx) * eased,
      ty: from.ty + (target.ty - from.ty) * eased,
    });
    if (progress === 1) onComplete();
    else frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => { cancelled = true; cancelAnimationFrame(frame); };
}
