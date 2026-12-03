import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useStore } from 'zustand';
import { Circle, Lightbulb, Pause, Play, RotateCcw, Smile, Star, Timer, X } from 'lucide-react';
import { Button, IconButton, Toggle } from '../../../ui/primitives';
import { useToast } from '../../../ui/Toast';
import type { SessionRuntime } from '../RoomPages';
import { publish } from '../TrainerBoardControls';
import { calculatorKeys, pressCalculatorKey, readCalculator } from './calculator';
import { playStickerPop, useBoardMusic } from './boardAudio';
import { FloatingCalculator } from './FloatingCalculator';
import { praise, widgetCopy as copy } from './widgetsStrings';
import './widgets.css';

export function Balloon() {
  return <span className="widget-balloon" aria-hidden="true" />;
}

const stickerIcons = { bubbles: Circle, smileys: Smile, balloons: Balloon, stars: Star };
const stickerColors = { bubbles: '#38bdf8', smileys: '#f59e0b', stars: '#eab308' };
const balloonColors = ['#ef4444', '#a855f7', '#0284c7', '#e77814', '#1ca663'];
type Sticker = { id: string; kind: keyof typeof stickerIcons; left: number; delay: number; color: string };

export function SharedWidgets({ rt, trainer, videoCard }: {
  rt: SessionRuntime; trainer: boolean; videoCard: RefObject<HTMLDivElement | null>;
}) {
  return <>
    <Stopwatch rt={rt} trainer={trainer} />
    <Calculator rt={rt} trainer={trainer} videoCard={videoCard} />
    <Meters rt={rt} />
    <Stickers rt={rt} trainer={trainer} />
    {!trainer && <><LearnerMusic rt={rt} /><PraiseBanner rt={rt} /></>}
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

function Calculator({ rt, trainer, videoCard }: {
  rt: SessionRuntime; trainer: boolean; videoCard: RefObject<HTMLDivElement | null>;
}) {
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
  return <FloatingCalculator videoCard={videoCard} trainer={trainer}
    close={trainer ? <IconButton label={copy.close} data-calculator-close
      onClick={() => publish(rt, 'calculator', { ...data, isOpen: false, allowed: false })}><X aria-hidden /></IconButton> : undefined}>
    <output aria-label={copy.calculatorDisplay} data-testid="shared-calculator-display">{state.display}</output>
    {state.divideByZero && <small role="alert">{copy.divide}</small>}
    <div className="calculator-keys">
      {calculatorKeys.map((key) => <Button key={key} disabled={!trainer && !allowed} onClick={() => {
        if (trainer) editCalculator(rt, key);
        else if (allowed) publish(rt, 'calc_op', { key, display: state.display });
      }}>{key}</Button>)}
    </div>
    {trainer && <div className="session-pop-row"><span>{copy.calculatorAccess}</span><Toggle label={copy.calculatorAccess} checked={allowed}
      onCheckedChange={(value) => publish(rt, 'calculator', { ...data, allowed: value })} /></div>}
    {state.history.length > 0 && <small>{state.history.at(-1)}</small>}
  </FloatingCalculator>;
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

function Stickers({ rt, trainer }: { rt: SessionRuntime; trainer: boolean }) {
  const toast = useToast();
  const incoming = useStore(rt.boardStore, (s) => s.ephemeralState.sticker);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const remove = (id: string) => setStickers((previous) => previous.filter((sticker) => sticker.id !== id));

  useEffect(() => rt.transport.onMessage((msg) => {
    if (msg.type !== 'ephemeral' || msg.payload.topic !== 'sticker_pop') return;
    const { id } = msg.payload.data;
    if (typeof id !== 'string') return;
    remove(id);
    if (trainer) toast(copy.popped);
  }), [rt, toast, trainer]);

  useEffect(() => {
    if (typeof incoming?.type !== 'string' || !Object.hasOwn(stickerIcons, incoming.type)) return;
    const kind = incoming.type as Sticker['kind'];
    const count = typeof incoming.count === 'number' ? Math.max(1, Math.min(12, Math.floor(incoming.count))) : 1;
    const waveId = typeof incoming.waveId === 'string' ? incoming.waveId : crypto.randomUUID();
    const phase = waveId.charCodeAt(0) || 0;
    const batch = Array.from({ length: count }, (_, index) => {
      const step = Math.floor(index / 2);
      const column = (phase + (index % 2 ? count - 1 - step : step)) % count;
      const color = kind === 'balloons' ? balloonColors[(index + phase) % balloonColors.length]! : stickerColors[kind];
      return { id: `${waveId}:${index}`, kind, left: 12 + 76 * ((column + .5) / count), delay: index * .36, color };
    });
    setStickers((previous) => [...previous.slice(-24), ...batch]);
  }, [incoming]);
  return <div className="widget-sticker-field">{stickers.map(({ id, kind, left, delay, color }) => {
    const Icon = stickerIcons[kind];
    return <IconButton label={kind === 'balloons' ? copy.popBalloon : copy.pop} className="widget-sticker"
      key={id} data-sticker-id={id} style={{ color, left: `${left}%`, animationDelay: `${delay}s` }}
      onAnimationEnd={() => remove(id)} onClick={() => { remove(id); playStickerPop(); publish(rt, 'sticker_pop', { id }); }}><Icon aria-hidden /></IconButton>;
  })}</div>;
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
