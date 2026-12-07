import { useRef, useState, type PointerEvent, type ReactNode, type Ref } from 'react';

type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export function SnapCard({ children, className, testId, cardRef, initialCorner = 'top-left' }: {
  children: ReactNode;
  className: string;
  testId: string;
  cardRef?: Ref<HTMLDivElement>;
  initialCorner?: Corner;
}) {
  const [corner, setCorner] = useState<Corner>(initialCorner);
  const drag = useRef<{ id: number; x: number; y: number; card: DOMRect; area: DOMRect } | null>(null);
  const position = (event: PointerEvent<HTMLDivElement>, start: NonNullable<typeof drag.current>) => ({
    x: Math.max(start.area.left, Math.min(start.area.right - start.card.width, start.card.left + event.clientX - start.x)),
    y: Math.max(start.area.top, Math.min(start.area.bottom - start.card.height, start.card.top + event.clientY - start.y)),
  });

  return (
    <div ref={cardRef} className={`session-snap ${className}`} data-corner={corner} data-testid={testId}
      onPointerDown={(event) => {
        if (event.button !== 0 || (event.target as Element).closest('button, input, select, video')) return;
        const node = event.currentTarget;
        if (!node.parentElement) return;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
          card: node.getBoundingClientRect(), area: node.parentElement.getBoundingClientRect() };
        node.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || start.id !== event.pointerId) return;
        const { x, y } = position(event, start);
        event.currentTarget.style.transform = `translate(${x - start.card.left}px,${y - start.card.top}px)`;
      }}
      onPointerUp={(event) => {
        const start = drag.current;
        if (!start || start.id !== event.pointerId) return;
        const { x, y } = position(event, start);
        const right = x + start.card.width / 2 > start.area.left + start.area.width / 2;
        const bottom = y + start.card.height / 2 > start.area.top + start.area.height / 2;
        setCorner(`${bottom ? 'bottom' : 'top'}-${right ? 'right' : 'left'}`);
        drag.current = null;
        event.currentTarget.style.transform = '';
      }}
      onLostPointerCapture={(event) => {
        drag.current = null;
        event.currentTarget.style.transform = '';
      }}
    >
      {children}
    </div>
  );
}
