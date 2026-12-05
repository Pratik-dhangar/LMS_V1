import { useState } from 'react';
import type { ArrowObj, ShapeObj } from '@live-session-studio/protocol';

export function ShapeCard({ object, trainer, selected, onLabel }: {
  object: ShapeObj | ArrowObj; trainer: boolean; selected: boolean; onLabel: (label: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(object.kind === 'shape' ? object.label ?? '' : '');
  const pad = Math.max(1, object.strokeWidth / 2);
  const w = Math.max(1, object.w), h = Math.max(1, object.h);
  const marker = `arrow-${object.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  const start = object.kind === 'arrow' && ['tr-bl', 'br-tl'].includes(object.dir) ? w - pad : pad;
  const end = w - start;
  const y1 = object.kind === 'arrow' && ['br-tl', 'bl-tr'].includes(object.dir) ? h - pad : pad;
  const y2 = h - y1;
  const save = () => { setEditing(false); onLabel(label.trim()); };
  return <div data-object-id={object.id} data-testid={`object-${object.id}`} role="img"
    aria-label={object.kind === 'shape' ? object.shape === 'rect' ? 'rectangle' : object.shape : object.head === 'none' ? 'line' : 'arrow'}
    className={`board-shape ${selected ? 'board-selected' : ''}`}
    style={{ position: 'absolute', left: object.x, top: object.y, width: w, height: h, zIndex: object.z }}
    onDoubleClick={(event) => {
      if (!trainer || object.kind !== 'shape') return;
      event.stopPropagation(); setLabel(object.label ?? ''); setEditing(true);
    }}>
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" style={{ overflow: 'visible' }}>
      {object.kind === 'shape' ? <g stroke={object.stroke} strokeWidth={object.strokeWidth} fill={object.fill ?? 'none'}>
        {object.shape === 'rect' && <rect x={pad} y={pad} width={Math.max(0, w - 2 * pad)} height={Math.max(0, h - 2 * pad)} />}
        {object.shape === 'ellipse' && <ellipse cx={w / 2} cy={h / 2} rx={Math.max(0, w / 2 - pad)} ry={Math.max(0, h / 2 - pad)} />}
        {object.shape === 'triangle' && <path d={`M${w / 2},${pad} L${w - pad},${h - pad} L${pad},${h - pad} Z`} />}
      </g> : <>
        <defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10Z" fill={object.stroke} />
        </marker></defs>
        <line x1={start} y1={y1} x2={end} y2={y2} stroke={object.stroke} strokeWidth={object.strokeWidth}
          markerEnd={object.head !== 'none' ? `url(#${marker})` : undefined} markerStart={object.head === 'both' ? `url(#${marker})` : undefined} />
      </>}
      {object.kind === 'shape' && !editing && <text x={w / 2} y={h / 2}
        textAnchor="middle" dominantBaseline="central" fill={object.stroke}
        fontSize={Math.max(.1, Math.min(24, h / 4, (w * (object.shape === 'triangle' ? .42 : .8)) / Math.max(1, object.label?.length ?? 1)))}>{object.label}</text>}
    </svg>
    {editing && <input autoFocus value={label} maxLength={200} aria-label="Shape label"
      className="board-shape-label" onChange={(event) => setLabel(event.target.value)}
      onPointerDown={(event) => event.stopPropagation()} onBlur={save} onKeyDown={(event) => {
        if (event.key === 'Enter') save();
        if (event.key === 'Escape') setEditing(false);
      }} />}
    {trainer && selected && (object.kind === 'arrow' ? <>
      <div data-arrow-endpoint="0" data-arrow-id={object.id} data-testid={`arrow-start-${object.id}`} className="board-shape-resize" style={{ left: start, top: y1, right: 'auto', bottom: 'auto' }} />
      <div data-arrow-endpoint="1" data-arrow-id={object.id} data-testid={`arrow-end-${object.id}`} className="board-shape-resize" style={{ left: end, top: y2, right: 'auto', bottom: 'auto' }} />
    </> : <div data-resize-handle={object.id} data-testid={`resize-handle-${object.id}`} className="board-shape-resize" />)}
  </div>;
}
