import React from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { BoardObject, BucketObj, ImageObj, TextObj } from '@live-session-studio/protocol';
import { deleteBucketWithRelease, sendObjectUpdate } from './boardActions';
import type { BoardState, ViewportSize } from './boardStore';
import { BUCKET_RIM_HEIGHT, computeBucketLayout, type BucketItemPlacement } from './bucketLayout';
import { LearnerFrameOverlay } from './LearnerFrameOverlay';
import type { SendRelayFn } from './viewSync';

export interface ObjectLayerProps {
  store: StoreApi<BoardState>;
  layerRef: React.RefObject<HTMLDivElement | null>;
  send?: SendRelayFn;
  showLearnerOverlay?: boolean;
  learnerViewport?: ViewportSize;
}

interface BucketCardProps {
  bucket: BucketObj;
  itemCount: number;
  selected: boolean;
  isTrainer: boolean;
  onRename: (id: string, nextLabel: string) => void;
  onDelete: (bucket: BucketObj) => void;
}

const BucketCard: React.FC<BucketCardProps> = ({
  bucket,
  itemCount,
  selected,
  isTrainer,
  onRename,
  onDelete,
}) => {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(bucket.label);

  React.useEffect(() => {
    setDraft(bucket.label);
  }, [bucket.label]);

  const commitRename = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== bucket.label) {
      onRename(bucket.id, trimmed);
    } else {
      setDraft(bucket.label);
    }
  };

  return (
    <div
      data-object-id={bucket.id}
      data-testid={`bucket-${bucket.id}`}
      style={{
        position: 'absolute',
        left: `${bucket.x}px`,
        top: `${bucket.y}px`,
        width: `${bucket.w}px`,
        height: `${bucket.h}px`,
        zIndex: bucket.z,
      }}
      className={`select-none ${selected ? 'outline-2 outline-dashed outline-sky-400 outline-offset-2 rounded-b-xl' : ''}`}
    >
      {/* Curved handle above rim + tapered SVG body */}
      <svg
        viewBox="0 0 200 180"
        preserveAspectRatio="none"
        className="w-full h-full pointer-events-none overflow-visible"
      >
        <path
          d="M 70 0 C 70 -18, 130 -18, 130 0"
          fill="none"
          stroke={bucket.color}
          strokeWidth="5"
          strokeLinecap="round"
        />
        {/* Tapered body: wider at top, rounded bottom corners */}
        <path
          d="M 4 28 L 196 28 L 180 166 Q 178 178 166 178 L 34 178 Q 22 178 20 166 Z"
          fill={bucket.color}
          fillOpacity="0.22"
          stroke={bucket.color}
          strokeWidth="3"
        />
        {/* Rim bar across the top */}
        <rect
          x="0"
          y="0"
          width="200"
          height="30"
          rx="6"
          fill={bucket.color}
        />
      </svg>

      {/* Sharp HTML rim bar: centred light-bg name label, count badge, delete button */}
      <div
        className="absolute inset-x-0 top-0 flex items-center justify-between px-2"
        style={{ height: `${BUCKET_RIM_HEIGHT}px` }}
      >
        <div className="w-10" />
        <div className="flex-1 flex justify-center min-w-0 px-1">
          {editing && isTrainer ? (
            <input
              data-testid={`bucket-rename-input-${bucket.id}`}
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') {
                  setDraft(bucket.label);
                  setEditing(false);
                }
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="px-2 py-0.5 rounded bg-white text-slate-900 text-xs font-semibold text-center w-28 outline-none ring-2 ring-sky-400"
            />
          ) : (
            <span
              data-testid={`bucket-label-${bucket.id}`}
              onDoubleClick={(e) => {
                if (!isTrainer) return;
                e.stopPropagation();
                setEditing(true);
              }}
              className="px-2.5 py-0.5 rounded bg-white/95 text-slate-900 text-xs font-semibold shadow-sm truncate max-w-full"
            >
              {bucket.label}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <span
            data-testid={`bucket-count-${bucket.id}`}
            className="px-1.5 py-0.5 rounded-full bg-slate-950/80 text-white text-[10px] font-bold min-w-[20px] text-center"
          >
            {itemCount}
          </span>
          {isTrainer && (
            <button
              type="button"
              data-testid={`bucket-delete-${bucket.id}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onDelete(bucket);
              }}
              title="Delete bucket"
              className="w-5 h-5 rounded-full bg-slate-950/70 hover:bg-rose-600 text-white text-[11px] leading-none flex items-center justify-center"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {/* Bottom resize handle (trainer only) */}
      {isTrainer && (
        <div
          data-resize-handle={bucket.id}
          data-testid={`resize-handle-${bucket.id}`}
          title="Resize bucket"
          className="absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 w-10 h-3 rounded-full bg-white border border-slate-700 shadow cursor-ns-resize"
        />
      )}
    </div>
  );
};

interface TextCardProps {
  txt: TextObj;
  selected: boolean;
  isTrainer: boolean;
  onSaveText: (id: string, text: string) => void;
}

const TextCard: React.FC<TextCardProps> = ({ txt, selected, isTrainer, onSaveText }) => {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(txt.text);

  React.useEffect(() => {
    setDraft(txt.text);
  }, [txt.text]);

  const commitText = () => {
    setEditing(false);
    if (draft !== txt.text) {
      onSaveText(txt.id, draft);
    }
  };

  return (
    <div
      data-object-id={txt.id}
      data-testid={`object-${txt.id}`}
      onDoubleClick={(e) => {
        if (!isTrainer) return;
        e.stopPropagation();
        setEditing(true);
      }}
      style={{
        position: 'absolute',
        left: `${txt.x}px`,
        top: `${txt.y}px`,
        width: `${txt.w}px`,
        height: `${txt.h}px`,
        zIndex: txt.z,
        color: txt.color ?? '#f8fafc',
        fontSize: `${txt.fontSize ?? 18}px`,
      }}
      className={`rounded-lg border border-sky-500/50 bg-slate-900/85 p-3 shadow-md whitespace-pre-wrap leading-snug select-none ${
        selected ? 'outline-2 outline-dashed outline-sky-400 outline-offset-2' : ''
      }`}
    >
      {editing && isTrainer ? (
        <textarea
          data-testid={`text-edit-${txt.id}`}
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitText}
          onPointerDown={(e) => e.stopPropagation()}
          className="w-full h-full bg-slate-950/90 text-white text-sm p-1 rounded outline-none resize-none"
        />
      ) : (
        txt.text
      )}
    </div>
  );
};

export const ObjectLayer: React.FC<ObjectLayerProps> = ({
  store,
  layerRef,
  send,
  showLearnerOverlay = false,
  learnerViewport,
}) => {
  const [objects, setObjects] = React.useState<BoardObject[]>(() => store.getState().objects);
  const [selectedIds, setSelectedIds] = React.useState<string[]>(() => store.getState().selectedIds);
  const [role, setRole] = React.useState(() => store.getState().role);

  React.useEffect(() => {
    const s = store.getState();
    setObjects(s.objects);
    setSelectedIds(s.selectedIds);
    setRole(s.role);
    return store.subscribe((state, prev) => {
      if (state.objects !== prev.objects) setObjects(state.objects);
      if (state.selectedIds !== prev.selectedIds) setSelectedIds(state.selectedIds);
      if (state.role !== prev.role) setRole(state.role);
    });
  }, [store]);

  const isTrainer = role === 'trainer';
  const buckets = objects.filter((o): o is BucketObj => o.kind === 'bucket');

  // Compute derived placements for items contained inside buckets
  const placementById = new Map<string, BucketItemPlacement>();
  const countByBucketId = new Map<string, number>();
  for (const b of buckets) {
    const contained = objects.filter((o) => o.kind !== 'bucket' && o.bucketId === b.id);
    countByBucketId.set(b.id, contained.length);
    const layout = computeBucketLayout(b, contained);
    for (const pl of layout.placements) {
      placementById.set(pl.id, pl);
    }
  }

  const handleRenameBucket = (id: string, nextLabel: string) => {
    if (!send || !isTrainer) return;
    const prev = store.getState().replica.getObject(id) as BucketObj | undefined;
    if (!prev) return;
    const baseRev = prev.rev;
    sendObjectUpdate(store, id, { label: nextLabel }, send);
    store.getState().history.push({
      kind: 'object_update',
      id,
      expectedRev: baseRev + 1,
      beforePatch: { label: prev.label },
      afterPatch: { label: nextLabel },
    });
    store.getState().syncHistoryCounts();
  };

  const handleDeleteBucket = (bucket: BucketObj) => {
    if (!send || !isTrainer) return;
    deleteBucketWithRelease(store, bucket, send);
  };

  const handleSaveText = (id: string, nextText: string) => {
    if (!send || !isTrainer) return;
    const prev = store.getState().replica.getObject(id) as TextObj | undefined;
    if (!prev) return;
    const baseRev = prev.rev;
    sendObjectUpdate(store, id, { text: nextText }, send);
    store.getState().history.push({
      kind: 'object_update',
      id,
      expectedRev: baseRev + 1,
      beforePatch: { text: prev.text },
      afterPatch: { text: nextText },
    });
    store.getState().syncHistoryCounts();
  };

  const { tx, ty, scale } = store.getState().camera;

  return (
    <div
      ref={layerRef}
      data-testid="object-layer"
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        transformOrigin: '0 0',
        transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
        willChange: 'transform',
        pointerEvents: 'none',
      }}
    >
      <div style={{ pointerEvents: 'auto' }}>
        {objects.map((obj) => {
          const isSelected = selectedIds.includes(obj.id);
          const derived = placementById.get(obj.id);
          const effX = derived ? derived.x : obj.x;
          const effY = derived ? derived.y : obj.y;
          const effW = derived ? derived.w : obj.w;
          const effH = derived ? derived.h : obj.h;

          if (obj.kind === 'bucket') {
            return (
              <BucketCard
                key={obj.id}
                bucket={obj}
                itemCount={countByBucketId.get(obj.id) ?? 0}
                selected={isSelected}
                isTrainer={isTrainer}
                onRename={handleRenameBucket}
                onDelete={handleDeleteBucket}
              />
            );
          }

          if (obj.kind === 'image') {
            const img = obj as ImageObj;
            return (
              <div
                key={img.id}
                data-object-id={img.id}
                data-testid={`object-${img.id}`}
                style={{
                  position: 'absolute',
                  left: `${effX}px`,
                  top: `${effY}px`,
                  width: `${effW}px`,
                  height: `${effH}px`,
                  zIndex: derived ? obj.z + 100 : obj.z,
                }}
                className={`rounded-lg overflow-visible border border-slate-600/80 bg-slate-900 shadow-lg flex flex-col select-none ${
                  isSelected ? 'outline-2 outline-dashed outline-sky-400 outline-offset-2' : ''
                }`}
              >
                <img
                  src={img.src}
                  alt={img.title ?? 'Board image'}
                  className="w-full h-full object-cover rounded-lg pointer-events-none select-none"
                  draggable={false}
                />
                {img.title && (
                  <div className="absolute bottom-0 inset-x-0 bg-slate-950/75 px-2 py-0.5 text-[10px] text-slate-200 truncate rounded-b-lg pointer-events-none">
                    {img.title}
                  </div>
                )}
                {isTrainer && !derived && (
                  <div
                    data-resize-handle={img.id}
                    data-testid={`resize-handle-${img.id}`}
                    title="Resize image"
                    className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-sm bg-white border border-slate-800 shadow cursor-nwse-resize"
                  />
                )}
              </div>
            );
          }

          if (obj.kind === 'text') {
            return (
              <TextCard
                key={obj.id}
                txt={{ ...obj, x: effX, y: effY, w: effW, h: effH }}
                selected={isSelected}
                isTrainer={isTrainer}
                onSaveText={handleSaveText}
              />
            );
          }

          // Placeholder boxes for video, pdf, youtube
          return (
            <div
              key={obj.id}
              data-object-id={obj.id}
              data-testid={`object-${obj.id}`}
              style={{
                position: 'absolute',
                left: `${effX}px`,
                top: `${effY}px`,
                width: `${effW}px`,
                height: `${effH}px`,
                zIndex: derived ? obj.z + 100 : obj.z,
              }}
              className={`rounded-lg border border-slate-500 bg-slate-800/90 flex items-center justify-center text-xs font-semibold text-slate-200 uppercase tracking-wider select-none ${
                isSelected ? 'outline-2 outline-dashed outline-sky-400 outline-offset-2' : ''
              }`}
            >
              {obj.kind}
            </div>
          );
        })}
      </div>

      {showLearnerOverlay && (
        <LearnerFrameOverlay store={store} learnerViewport={learnerViewport} />
      )}
    </div>
  );
};
