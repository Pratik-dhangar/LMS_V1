import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand';
import { Circle, Lightbulb, PartyPopper, Pause, Play, RotateCcw, Smile, Star, Timer, X } from 'lucide-react';
import { Button, IconButton, Toggle } from '../../../ui/primitives';
import { useToast } from '../../../ui/Toast';
import type { SessionRuntime } from '../RoomPages';
import { publish } from '../TrainerBoardControls';
import { calculatorKeys, pressCalculatorKey, readCalculator } from './calculator';
import { playStickerPop, useBoardMusic } from './boardAudio';
import { praise, widgetCopy as copy } from './widgetsStrings';
import './widgets.css';

const stickerIcons = { bubbles: Circle, smileys: Smile, balloons: PartyPopper, stars: Star };
const stickerColors = { bubbles: '#38bdf8', smileys: '#f59e0b', balloons: '#ef4444', stars: '#eab308' };
type Sticker = { id: string; kind: keyof typeof stickerIcons; left: number; delay: number };

export function SharedWidgets({ rt, trainer }: { rt: SessionRuntime; trainer: boolean }) {
  return <>
    <Stopwatch rt={rt} trainer={trainer} />
    <Calculator rt={rt} trainer={trainer} />
    <Meters rt={rt} />
    {trainer ? <StickerNotice rt={rt} /> : <><LearnerMusic rt={rt} /><Stickers rt={rt} /><PraiseBanner rt={rt} /></>}
  </>;
}

function Stopwatch({ rt, trainer }: { rt: SessionRuntime; trainer: boolean }) {
  const data = useStore(rt.boardStore, (s) => s.ephemeralState.stopwatch);
  const label = useRef<HTMLSpanElement>(null);
  const opened = data !== undefined && data.open !== false;
  const elapsed = typeof data?.elapsedMs === 'number' ? data.elapsedMs : 0;
  const started = data?.isRunning && typeof data.startedAt === 'number' ? data.startedAt : null;
  const elapsedNow = (now: number) => elapsed + (started === null ? 0 : Math.max(0, now - started));

  useEffect(() => {
    if (!opened) return;
    const writeTime = () => {
      const seconds = Math.floor((elapsed + (started === null ? 0 : Math.max(0, Date.now() - started))) / 1000);
      const pad = (value: number) => String(value).padStart(2, '0');
      if (label.current) label.current.textContent = `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
    };
    writeTime();
    if (started === null) return;
    const interval = window.setInterval(writeTime, 250);
    return () => window.clearInterval(interval);
  }, [elapsed, started, opened]);

  if (!opened) return null;
  return <div data-testid="shared-stopwatch" className={`widget-stopwatch ${trainer ? 'trainer' : ''}`} aria-label={copy.stopwatch}>
    <Timer size={18} aria-hidden /><span ref={label} />
    {trainer && <><IconButton label={started === null ? copy.start : copy.pause} onClick={() => {
      const now = Date.now();
      publish(rt, 'stopwatch', { open: true, isRunning: started === null, elapsedMs: elapsedNow(now), startedAt: started === null ? now : null });
    }}>{started === null ? <Play aria-hidden /> : <Pause aria-hidden />}</IconButton>
    <IconButton label={copy.reset} onClick={() => publish(rt, 'stopwatch', { open: true, isRunning: false, elapsedMs: 0, startedAt: null })}><RotateCcw aria-hidden /></IconButton></>}
  </div>;
}

function editCalculator(rt: SessionRuntime, key: string) {
  const previous = rt.boardStore.getState().ephemeralState.calculator;
  if (previous?.isOpen !== true) return;
  const decoded = readCalculator(previous);
  const next = pressCalculatorKey(decoded, key);
  if (next !== decoded) publish(rt, 'calculator', { ...previous, ...next });
}

function Calculator({ rt, trainer }: { rt: SessionRuntime; trainer: boolean }) {
  const data = useStore(rt.boardStore, (s) => s.ephemeralState.calculator);
  const state = readCalculator(data);
  const allowed = data?.allowed === true;
  useEffect(() => {
    if (!trainer) return;
    return rt.transport.onMessage((msg) => {
      if (msg.type !== 'ephemeral' || msg.payload.topic !== 'calc_op') return;
      const { key } = msg.payload.data;
      if (typeof key === 'string' && rt.boardStore.getState().ephemeralState.calculator?.allowed === true) editCalculator(rt, key);
    });
  }, [rt, trainer]);

  if (data?.isOpen !== true) return null;
  return <section className="widget-calculator" aria-label={copy.calculator}>
    <header><strong>{copy.calculator}</strong>{trainer && <IconButton label={copy.close} onClick={() => publish(rt, 'calculator', { ...data, isOpen: false, allowed: false })}><X aria-hidden /></IconButton>}</header>
    <output aria-label={copy.calculatorDisplay} data-testid="shared-calculator-display">{state.display}</output>
    {state.divideByZero && <small role="alert">{copy.divide}</small>}
    {trainer && <div className="session-pop-row"><span>{copy.calculatorAccess}</span><Toggle label={copy.calculatorAccess} checked={allowed}
      onCheckedChange={(value) => publish(rt, 'calculator', { ...data, allowed: value })} /></div>}
    <div className="calculator-keys">
      {calculatorKeys.map((key) => <Button key={key} disabled={!trainer && !allowed} onClick={() => {
        if (trainer) editCalculator(rt, key);
        else if (allowed) publish(rt, 'calc_op', { key, display: state.display });
      }}>{key}</Button>)}
    </div>
    {state.history.length > 0 && <small>{state.history.at(-1)}</small>}
  </section>;
}

function Meters({ rt }: { rt: SessionRuntime }) {
  const meter = useStore(rt.boardStore, (s) => s.ephemeralState.prompt_meter?.value);
  const reinforcement = useStore(rt.boardStore, (s) => s.ephemeralState.reinforcement);
  if (reinforcement?.visible !== true) return null;
  const level = typeof meter === 'number' ? Math.min(5, Math.max(0, Math.ceil(meter / 20))) : 0;
  const power = typeof reinforcement.value === 'number' ? Math.max(0, Math.min(100, reinforcement.value)) : 0;
  const tint = typeof reinforcement.color === 'string' && /^#[0-9a-f]{6}$/i.test(reinforcement.color) ? reinforcement.color : 'var(--studio-accent)';
  return <div className="widget-meters" data-testid="shared-meters">
    {level > 0 && <span role="meter" aria-label={copy.practice} aria-valuemin={0} aria-valuemax={5} aria-valuenow={level}>
      {Array.from({ length: 5 }, (_, index) => <i key={index} data-filled={index < level} />)}
    </span>}
    <span role="meter" aria-label={copy.reinforcement} aria-valuemin={0} aria-valuemax={100} aria-valuenow={power}
      style={{ '--meter-tint': tint, '--meter-glow': `${power / 5}px` } as CSSProperties}><Lightbulb size={24} aria-hidden /></span>
  </div>;
}

function LearnerMusic({ rt }: { rt: SessionRuntime }) {
  const music = useStore(rt.boardStore, (s) => s.ephemeralState.music);
  const { playing, blocked, enable } = useBoardMusic(music);
  if (!playing) return null;
  return <div data-testid="shared-music" data-track={String(music?.track ?? '1')} className="widget-music" aria-label={copy.music}>
    {blocked && <Button onClick={enable}>{copy.enableSound}</Button>}
  </div>;
}

function StickerNotice({ rt }: { rt: SessionRuntime }) {
  const toast = useToast();
  useEffect(() => rt.transport.onMessage((msg) => {
    if (msg.type === 'ephemeral' && msg.payload.topic === 'sticker_pop') toast(copy.popped);
  }), [rt, toast]);
  return null;
}

function Stickers({ rt }: { rt: SessionRuntime }) {
  const incoming = useStore(rt.boardStore, (s) => s.ephemeralState.sticker);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  useEffect(() => {
    if (typeof incoming?.type !== 'string' || !Object.hasOwn(stickerIcons, incoming.type)) return;
    const kind = incoming.type as Sticker['kind'];
    const count = typeof incoming.count === 'number' ? Math.max(1, Math.min(12, incoming.count)) : 1;
    const batch = Array.from({ length: count }, (_, index) => ({ id: crypto.randomUUID(), kind,
      left: 10 + Math.random() * 75, delay: index * 0.15 }));
    setStickers((previous) => [...previous.slice(-24), ...batch]);
  }, [incoming]);
  const remove = (id: string) => setStickers((previous) => previous.filter((sticker) => sticker.id !== id));
  return <>{stickers.map(({ id, kind, left, delay }) => {
    const Icon = stickerIcons[kind];
    return <IconButton label={copy.pop} className="widget-sticker" key={id} style={{ color: stickerColors[kind], left: `${left}%`, animationDelay: `${delay}s` }}
      onAnimationEnd={() => remove(id)} onClick={() => { remove(id); playStickerPop(); publish(rt, 'sticker_pop', { id }); }}><Icon aria-hidden /></IconButton>;
  })}</>;
}

function PraiseBanner({ rt }: { rt: SessionRuntime }) {
  const reaction = useStore(rt.boardStore, (s) => s.ephemeralState.reaction);
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    if (typeof reaction?.type !== 'string' || !Object.hasOwn(praise, reaction.type)) return;
    setLabel(praise[reaction.type as keyof typeof praise]);
    const timer = window.setTimeout(() => setLabel(null), 2100);
    return () => window.clearTimeout(timer);
  }, [reaction]);
  return label ? <div className="widget-praise" role="status"><Star aria-hidden />{label}</div> : null;
}
