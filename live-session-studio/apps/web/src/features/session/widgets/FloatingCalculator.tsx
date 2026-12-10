import { useCallback, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Move } from 'lucide-react';
import { IconButton } from '../../../ui/primitives';
import { widgetCopy as copy } from './widgetsStrings';

type Point = { x: number; y: number };
const gap = 12;
const minimumSpace = 132;

export function FloatingCalculator({ videoCard, trainer, close, children }: {
  videoCard: RefObject<HTMLDivElement | null>;
  trainer: boolean;
  close?: ReactNode;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const moved = useRef<Point | null>(null);
  const drag = useRef<{ id: number; pointer: Point; origin: Point; height: number } | null>(null);

  const place = useCallback((requested?: Point, dragHeight?: number) => {
    const card = panel.current;
    const area = card?.parentElement;
    const video = videoCard.current;
    if (!card || !area?.clientHeight || !video) return;
    const stage = area.closest<HTMLElement>('.session-stage') ?? area;
    const metrics = getComputedStyle(stage);
    const gutter = parseFloat(metrics.getPropertyValue('--stage-gutter')) || 8;
    const controls = trainer ? parseFloat(metrics.getPropertyValue('--dock-offset')) || 80 : 62;
    const bottom = Math.max(gutter, area.clientHeight - controls);
    let panelBottom = bottom;
    const right = Math.max(gutter, area.clientWidth - gutter - card.offsetWidth);
    const freePosition = requested ?? moved.current;
    let x = freePosition?.x ?? video.offsetLeft;
    let y = freePosition?.y ?? video.offsetTop + video.offsetHeight + gap;

    if (freePosition) {
      const height = Math.min(dragHeight ?? card.offsetHeight, bottom - gutter);
      y = Math.min(y, bottom - height);
    } else if (bottom - y < minimumSpace) {
      if (video.offsetTop - gutter >= minimumSpace) {
        panelBottom = video.offsetTop - gap;
        y = Math.max(gutter, panelBottom - card.scrollHeight);
      } else {
        const beside = video.offsetLeft + video.offsetWidth + gap;
        x = beside <= right ? beside : video.offsetLeft - card.offsetWidth - gap;
        y = video.offsetTop;
      }
    }
    if (!freePosition) {
      const tools = area.querySelector<HTMLElement>('.session-corner .tool-rail');
      if (tools && x < tools.offsetLeft + tools.offsetWidth + gap && y + card.scrollHeight > tools.offsetTop) {
        x = tools.offsetLeft + tools.offsetWidth + gap;
      }
    }
    x = Math.max(gutter, Math.min(right, x));
    y = Math.max(gutter, Math.min(bottom, y));
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
    const available = panelBottom - y;
    card.style.maxHeight = `${available}px`;
    card.dataset['compact'] = String(available < (trainer ? 380 : 325));
    if (freePosition) moved.current = { x, y };
  }, [trainer, videoCard]);

  useLayoutEffect(() => {
    const area = panel.current?.parentElement;
    const video = videoCard.current;
    if (!area || !video) return;
    place();
    const resize = new ResizeObserver(() => place());
    resize.observe(video);
    resize.observe(area);
    const corner = new MutationObserver(() => place());
    corner.observe(video, { attributes: true, attributeFilter: ['data-corner'] });
    return () => { resize.disconnect(); corner.disconnect(); };
  }, [place, videoCard]);

  return <section ref={panel} className="widget-calculator" aria-label={copy.calculator}>
    <header onPointerDown={(event) => {
      const card = panel.current;
      if (!card || drag.current || event.button !== 0 || (event.target as Element).closest('[data-calculator-close]')) return;
      drag.current = {
        id: event.pointerId, pointer: { x: event.clientX, y: event.clientY },
        origin: { x: card.offsetLeft, y: card.offsetTop }, height: card.offsetHeight,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={(event) => {
      const start = drag.current;
      if (start?.id !== event.pointerId) return;
      place({ x: start.origin.x + event.clientX - start.pointer.x, y: start.origin.y + event.clientY - start.pointer.y }, start.height);
    }} onLostPointerCapture={(event) => {
      if (drag.current?.id === event.pointerId) drag.current = null;
    }}>
      <IconButton label={copy.moveCalculator} variant="ghost" onKeyDown={(event) => {
        const card = panel.current;
        const direction: Record<string, Point> = {
          ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
          ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
        };
        const delta = direction[event.key];
        if (!card || !delta) return;
        event.preventDefault();
        place({ x: card.offsetLeft + delta.x * 24, y: card.offsetTop + delta.y * 24 });
      }}><Move aria-hidden /></IconButton>
      <strong>{copy.calculator}</strong>
      {close}
    </header>
    {children}
  </section>;
}
