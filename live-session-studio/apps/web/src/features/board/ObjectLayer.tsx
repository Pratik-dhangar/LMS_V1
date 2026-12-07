import React from 'react';
import { X } from 'lucide-react';
import { ImageTile, RichTile } from '../session/assets/BoardMedia';
import { ShapeCard } from './ShapeCard';
import { assetCopy } from '../session/assets/assetStrings';
import './boardObjects.css';
import type { StoreApi } from 'zustand/vanilla';
import type { BoardObject, BucketObj, ImageObj, TextObj } from '@live-session-studio/protocol';
import { sendObjectAdd, sendObjectDelete, sendObjectUpdate } from './boardActions';
import type { BoardState, BoardTool } from './boardStore';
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
  renaming: boolean;
  onRenamStarted?: () => void;
  onRename: (id: string, nextLabel: string) => void;
  onDelete: (bucket: BucketObj) => void;
}

const BucketCard: React.FC<BucketCardProps> = ({
  bucket,
  itemCount,
  selected,
  isTrainer,
  renaming,
  onRenamStarted,
  onRename,
  onDelete,
}) => {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(bucket.label);

  React.useEffect(() => {
    setDraft(bucket.label);
  }, [bucket.label]);

  React.useEffect(() => {
    if (renaming && isTrainer) {
      setEditing(true);
      onRenamStarted?.();
    }
  }, [renaming, isTrainer, onRenamStarted]);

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
          style={{ pointerEvents: 'auto' }}
          onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onDelete(bucket); }}>
          <X size={15} aria-hidden />
        </button>}
      </div>
      {isTrainer && <div data-resize-handle={bucket.id} data-testid={`resize-handle-${bucket.id}`}
        title={boardCopy.resizeBucket} className="board-bucket-resize" />}
    </div>
  );
};

const DEVANAGARI_RE = /[\u0900-\u097F]/;
let devanagariFontLoaded = false;
function ensureDevanagariFont(text: string): void {
  if (devanagariFontLoaded || !DEVANAGARI_RE.test(text)) return;
  devanagariFontLoaded = true;
  void import('@fontsource/noto-sans-devanagari/400.css');
  void import('@fontsource/noto-sans-devanagari/700.css');
}

const TEXT_FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Devanagari", sans-serif';

interface TextCardProps {
  txt: TextObj;
  selected: boolean;
  isTrainer: boolean;
  editing: boolean;
  isNewDraft: boolean;
  store: StoreApi<BoardState>;
  send?: SendRelayFn;
}

const TextCard: React.FC<TextCardProps> = ({
  txt,
  selected,
  isTrainer,
  editing,
  isNewDraft,
  store,
  send,
}) => {
  const [draft, setDraft] = React.useState(txt.text);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const composingRef = React.useRef(false);
  const addedRef = React.useRef(!isNewDraft);
  const isAutoWidthRef = React.useRef(txt.w === 0);
  const initialRef = React.useRef({ text: txt.text, w: txt.w, h: txt.h });
  const throttleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestDraftRef = React.useRef(draft);
  latestDraftRef.current = draft;

  React.useEffect(() => {
    ensureDevanagariFont(txt.text);
  }, [txt.text]);

  React.useEffect(() => {
    if (!editing) {
      setDraft(txt.text);
    }
  }, [txt.text, editing]);

  React.useLayoutEffect(() => {
    if (editing && isTrainer) {
      addedRef.current = !isNewDraft;
      isAutoWidthRef.current = txt.w === 0;
      initialRef.current = { text: txt.text, w: txt.w, h: txt.h };
      setDraft(txt.text);
      const el = textareaRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }
  }, [editing, isTrainer, isNewDraft, txt.id]);

  React.useEffect(() => () => {
    if (throttleTimerRef.current !== null) {
      clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }
  }, []);

  const measureSize = React.useCallback((): { w: number; h: number } => {
    const el = containerRef.current;
    if (!el) return { w: Math.max(40, txt.w), h: Math.max(24, txt.h) };
    const w = isAutoWidthRef.current ? Math.max(24, el.offsetWidth) : Math.max(40, txt.w);
    const h = Math.max(24, el.offsetHeight);
    return { w, h };
  }, [txt.w, txt.h]);

  const flushSync = React.useCallback(
    (nextText: string) => {
      if (!send || !isTrainer) return;
      if (composingRef.current) return;
      const { w, h } = measureSize();
      if (!addedRef.current) {
        if (nextText.trim().length === 0) return;
        const created = sendObjectAdd(store, { ...txt, text: nextText, w, h }, send);
        addedRef.current = true;
        store.getState().setPendingTextDraft(null);
        store.getState().setSelection([created.id]);
      } else {
        sendObjectUpdate(store, txt.id, { text: nextText, w, h }, send);
      }
    },
    [send, isTrainer, measureSize, store, txt],
  );

  const scheduleSync = React.useCallback(
    () => {
      if (throttleTimerRef.current !== null) return;
      throttleTimerRef.current = setTimeout(() => {
        throttleTimerRef.current = null;
        flushSync(latestDraftRef.current);
      }, 300);
    },
    [flushSync],
  );

  const commitText = React.useCallback(() => {
    if (throttleTimerRef.current !== null) {
      clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }
    const finalText = latestDraftRef.current;
    const { w, h } = measureSize();
    store.getState().setEditingTextId(null);
    store.getState().setPendingTextDraft(null);
    if (!send || !isTrainer) return;

    if (isNewDraft) {
      if (finalText.trim().length === 0) {
        if (addedRef.current) {
          sendObjectDelete(store, txt.id, send);
        }
        return;
      }
      if (!addedRef.current) {
        sendObjectAdd(store, { ...txt, text: finalText, w, h }, send);
        addedRef.current = true;
      } else {
        sendObjectUpdate(store, txt.id, { text: finalText, w, h }, send);
      }
      const saved = store.getState().replica.getObject(txt.id);
      if (saved) {
        store.getState().history.push({ kind: 'object_add', obj: saved });
        store.getState().syncHistoryCounts();
      }
      store.getState().setSelection([txt.id]);
      return;
    }

    if (finalText.trim().length === 0) {
      sendObjectDelete(store, txt.id, send);
      return;
    }

    const init = initialRef.current;
    if (
      finalText !== init.text ||
      Math.abs(w - init.w) > 0.5 ||
      Math.abs(h - init.h) > 0.5
    ) {
      const updated = sendObjectUpdate(store, txt.id, { text: finalText, w, h }, send);
      if (updated) {
        store.getState().history.push({
          kind: 'object_update',
          id: txt.id,
          expectedRev: updated.rev + 1,
          beforePatch: { text: init.text, w: init.w, h: init.h },
          afterPatch: { text: finalText, w, h },
        });
        store.getState().syncHistoryCounts();
      }
    }
  }, [isNewDraft, isTrainer, measureSize, send, store, txt]);

  const fontSize = txt.fontSize ?? 24;
  const fontWeight = txt.bold ? 700 : 400;
  const textAlign = txt.align ?? 'left';
  const isFixedWidth = !isAutoWidthRef.current && txt.w > 0;

  return (
    <div
      ref={containerRef}
      data-object-id={txt.id}
      data-testid={`text-obj-${txt.id}`}
      onDoubleClick={(e) => {
        if (!isTrainer) return;
        e.stopPropagation();
        store.getState().setEditingTextId(txt.id);
        store.getState().setSelection([txt.id]);
      }}
      style={{
        position: 'absolute',
        left: `${txt.x}px`,
        top: `${txt.y}px`,
        width: isFixedWidth ? `${txt.w}px` : undefined,
        minWidth: editing && !isFixedWidth ? `${Math.max(120, fontSize * 4)}px` : undefined,
        maxWidth: !isFixedWidth ? '800px' : undefined,
        minHeight: `${Math.round(fontSize * 1.35 + 8)}px`,
        zIndex: txt.z,
        color: txt.color ?? 'var(--studio-ink)',
        fontSize: `${fontSize}px`,
        fontWeight,
        textAlign,
        lineHeight: 1.35,
        fontFamily: TEXT_FONT_FAMILY,
        display: editing ? (isFixedWidth ? 'grid' : 'inline-grid') : 'block',
        padding: '4px 6px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      }}
      className={`board-text select-none ${selected ? 'board-selected' : ''}`}
    >
      {editing && isTrainer ? (
        <>
          <div
            aria-hidden="true"
            style={{
              gridArea: '1 / 1',
              visibility: 'hidden',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              font: 'inherit',
              lineHeight: 'inherit',
              textAlign: 'inherit',
            }}
          >
            {(draft || 'Type here') + (draft.endsWith('\n') ? '\n' : '')}
          </div>
          <textarea
            ref={textareaRef}
            data-testid={`text-editor-${txt.id}`}
            placeholder="Type here"
            value={draft}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              composingRef.current = false;
              const next = e.currentTarget.value;
              setDraft(next);
              ensureDevanagariFont(next);
              scheduleSync();
            }}
            onChange={(e) => {
              const next = e.target.value;
              setDraft(next);
              ensureDevanagariFont(next);
              scheduleSync();
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape' && !composingRef.current) {
                e.preventDefault();
                commitText();
              }
            }}
            onBlur={commitText}
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              gridArea: '1 / 1',
              width: '100%',
              height: '100%',
              resize: 'none',
              overflow: 'hidden',
              background: 'transparent',
              border: 'none',
              outline: '1.5px solid var(--studio-accent)',
              borderRadius: '4px',
              padding: 0,
              margin: 0,
              font: 'inherit',
              lineHeight: 'inherit',
              textAlign: 'inherit',
              color: 'inherit',
            }}
          />
        </>
      ) : (
        txt.text
      )}
      {selected && isTrainer && !editing && (
        <div
          data-text-resize={txt.id}
          data-testid={`text-resize-right-${txt.id}`}
          title="Resize text width"
          style={{
            position: 'absolute',
            top: '50%',
            right: '-5px',
            transform: 'translateY(-50%)',
            width: '10px',
            height: '20px',
            borderRadius: '3px',
            background: 'white',
            border: '1.5px solid #0f172a',
            cursor: 'ew-resize',
            pointerEvents: 'auto',
          }}
        />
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
  const [tool, setTool] = React.useState<BoardTool>(() => store.getState().tool);
  const [editingTextId, setEditingTextId] = React.useState<string | null>(() => store.getState().editingTextId);
  const [renamingBucketId, setRenamingBucketId] = React.useState<string | null>(() => store.getState().renamingBucketId);
  const [pendingTextDraft, setPendingTextDraft] = React.useState<TextObj | null>(() => store.getState().pendingTextDraft);

  React.useEffect(() => {
    const s = store.getState();
    setObjects(s.objects);
    setSelectedIds(s.selectedIds);
    setRole(s.role);
    setTool(s.tool);
    setEditingTextId(s.editingTextId);
    setRenamingBucketId(s.renamingBucketId);
    setPendingTextDraft(s.pendingTextDraft);
    return store.subscribe((state, prev) => {
      if (state.objects !== prev.objects) setObjects(state.objects);
      if (state.selectedIds !== prev.selectedIds) setSelectedIds(state.selectedIds);
      if (state.role !== prev.role) setRole(state.role);
      if (state.tool !== prev.tool) setTool(state.tool);
      if (state.editingTextId !== prev.editingTextId) setEditingTextId(state.editingTextId);
      if (state.renamingBucketId !== prev.renamingBucketId) setRenamingBucketId(state.renamingBucketId);
      if (state.pendingTextDraft !== prev.pendingTextDraft) setPendingTextDraft(state.pendingTextDraft);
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
      <div style={{ pointerEvents: tool === 'select' || editingTextId !== null ? 'auto' : 'none' }}>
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
                renaming={renamingBucketId === obj.id}
                onRenamStarted={() => store.getState().setRenamingBucketId(null)}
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
                editing={editingTextId === obj.id}
                isNewDraft={false}
                store={store}
                send={send}
              />
            );
          }

          if (obj.kind === 'pdf') {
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
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                }}
                className={`board-pdf-object select-none ${
                  isSelected ? 'board-selected' : ''
                }`}
              >
                <RichTile object={obj} store={store} send={send} trainer={isTrainer} />
                {isTrainer && !derived && <div data-resize-handle={obj.id} data-testid={`resize-handle-${obj.id}`}
                  title={assetCopy.resize} className="absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded bg-white border border-slate-800 cursor-nwse-resize" />}
              </div>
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
        {pendingTextDraft && !objects.some((o) => o.id === pendingTextDraft.id) && (
          <TextCard
            key={pendingTextDraft.id}
            txt={pendingTextDraft}
            selected={selectedIds.includes(pendingTextDraft.id)}
            isTrainer={isTrainer}
            editing={editingTextId === pendingTextDraft.id}
            isNewDraft
            store={store}
            send={send}
          />
        )}
      </div>

    </div>
  );
};
