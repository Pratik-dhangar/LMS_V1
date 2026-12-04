import React from 'react';
import { X } from 'lucide-react';
import { ImageTile, RichTile } from '../session/assets/BoardMedia';
import { ShapeCard } from './ShapeCard';
import { assetCopy } from '../session/assets/assetStrings';
import './boardObjects.css';
import type { StoreApi } from 'zustand/vanilla';
import type { BoardObject, BucketObj, ImageObj, TextObj } from '@live-session-studio/protocol';
import { sendObjectDelete, sendObjectUpdate } from './boardActions';
import type { BoardState } from './boardStore';
import { computeBucketLayout, type BucketItemPlacement } from './bucketLayout';
import type { SendRelayFn } from './viewSync';

const boardCopy = { bucketName: 'Bucket name', renameBucket: 'Double-click to rename', deleteBucket: 'Delete bucket', resizeBucket: 'Resize bucket', image: 'Board image' };

export interface ObjectLayerProps {
  store: StoreApi<BoardState>;
  layerRef: React.RefObject<HTMLDivElement | null>;
  send?: SendRelayFn;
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
      className={`board-bucket ${selected ? 'board-selected' : ''}`}
      data-trainer={isTrainer}
      style={{ left: bucket.x, top: bucket.y, width: bucket.w, height: bucket.h, zIndex: bucket.z, '--bucket-color': bucket.color } as React.CSSProperties}
    >
      <div className="board-bucket-handle" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="board-bucket-body" aria-hidden>
        <path d="M0 0H100L91 92Q90 100 82 100H18Q10 100 9 92Z" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="board-bucket-rim">
        {editing && isTrainer ? (
          <input autoFocus maxLength={60} aria-label={boardCopy.bucketName} data-testid={`bucket-rename-input-${bucket.id}`}
            value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitRename();
              if (event.key === 'Escape') {
                setDraft(bucket.label);
                setEditing(false);
              }
            }}
            onPointerDown={(event) => event.stopPropagation()} className="board-bucket-label" />
        ) : (
          <span className="board-bucket-label" title={isTrainer ? boardCopy.renameBucket : undefined}
            data-testid={`bucket-label-${bucket.id}`} onDoubleClick={(event) => {
              if (!isTrainer) return;
              event.stopPropagation();
              setEditing(true);
            }}>
            {bucket.label}
          </span>
        )}
        <span data-testid={`bucket-count-${bucket.id}`} className="board-bucket-count">{itemCount}</span>
        {isTrainer && <button type="button" aria-label={boardCopy.deleteBucket} title={boardCopy.deleteBucket}
          data-testid={`bucket-delete-${bucket.id}`} className="board-bucket-delete"
          onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onDelete(bucket); }}>
          <X size={15} aria-hidden />
        </button>}
      </div>
      {isTrainer && <div data-resize-handle={bucket.id} data-testid={`resize-handle-${bucket.id}`}
        title={boardCopy.resizeBucket} className="board-bucket-resize" />}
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
        color: txt.color ?? 'var(--studio-ink)',
        fontSize: `${txt.fontSize ?? 18}px`,
      }}
      className={`board-text whitespace-pre-wrap leading-snug select-none ${
        selected ? 'board-selected' : ''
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
    sendObjectDelete(store, bucket.id, send);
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

          if (obj.kind === 'shape' || obj.kind === 'arrow') {
            return <ShapeCard key={obj.id} object={{ ...obj, x: effX, y: effY, w: effW, h: effH }} trainer={isTrainer}
              selected={isSelected} onLabel={(label) => {
                if (send && isTrainer) {
                  const previous = obj.kind === 'shape' ? obj.label : undefined;
                  const updated = sendObjectUpdate(store, obj.id, { label }, send);
                  if (updated) {
                    store.getState().history.push({ kind: 'object_update', id: obj.id, expectedRev: updated.rev + 1,
                      beforePatch: { label: previous ?? '' }, afterPatch: { label } });
                    store.getState().syncHistoryCounts();
                  }
                }
              }} />;
          }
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
                className={`board-item flex flex-col select-none ${
                  isSelected ? 'board-selected' : ''
                }`}
              >
                <ImageTile key={img.src} image={img} label={boardCopy.image} />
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
              className={`board-rich-object select-none ${
                isSelected ? 'board-selected' : ''
              }`}
            >
              <div className="board-rich-title">{obj.kind === 'youtube' ? assetCopy.embedded : assetCopy.kinds[obj.kind]}</div>
              <RichTile object={obj} store={store} send={send} trainer={isTrainer} />
              {isTrainer && !derived && <div data-resize-handle={obj.id} data-testid={`resize-handle-${obj.id}`}
                title={assetCopy.resize} className="absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded bg-white border border-slate-800 cursor-nwse-resize" />}
            </div>
          );
        })}
      </div>

    </div>
  );
};
