import { useEffect, useRef, useState } from 'react';
import { Check, CircleHelp, X } from 'lucide-react';
import { useStore } from 'zustand';
import { Icon } from '../../ui/icons';
import { Button, IconButton, Popover } from '../../ui/primitives';
import type { SessionRuntime } from './RoomPages';
import { publish } from './TrainerBoardControls';

type Kind = 'done' | 'help' | 'mood';
const labels = { done: "I'm done", help: 'I need help', happy: 'Happy', okay: 'Okay', sad: 'Sad', tired: 'Tired' };
const moods = { happy: '1f642', okay: '1f610', sad: '2639', tired: '1f319' } as const;
type Mood = keyof typeof moods;
type Signal = { id: number; name: string; receivedAt: Date; acknowledged: boolean } & (
  { kind: 'mood'; mood: Mood } | { kind: 'done' | 'help' }
);
const moodKeys = Object.keys(moods) as Mood[];
const signalTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function MoodEmoji({ mood, decorative = false }: { mood: Mood; decorative?: boolean }) {
  return <img className="signal-mood-emoji" width={28} height={28}
    src={`${import.meta.env.BASE_URL}signal-emoji/emoji_u${moods[mood]}.svg`} alt={decorative ? '' : labels[mood]} />;
}

function SignalIcon({ signal }: { signal: Signal }) {
  if (signal.kind === 'mood') return <MoodEmoji mood={signal.mood} />;
  const Glyph = signal.kind === 'done' ? Check : CircleHelp;
  return <span className="signal-kind-icon" data-kind={signal.kind}><Glyph size={17} aria-hidden /></span>;
}

export function LearnerSignals({ rt }: { rt: SessionRuntime }) {
  const [pending, setPending] = useState<Partial<Record<Kind, string>>>({});
  const [open, setOpen] = useState(false);
  const sent = useRef<Partial<Record<Kind, number>>>({});
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 200);
    const remove = rt.transport.onMessage((msg) => {
      if (msg.type !== 'ephemeral' || msg.payload.topic !== 'signal_ack') return;
      const kind = msg.payload.data['kind'] as Kind;
      setPending(previous => { const next = { ...previous }; delete next[kind]; return next; });
    });
    return () => { clearInterval(timer); remove(); };
  }, [rt]);
  const disabled = (kind: Kind) => Boolean(pending[kind]) || clock - (sent.current[kind] ?? -Infinity) < 3000;
  const send = (kind: Kind, mood?: Mood) => {
    if (disabled(kind) || Date.now() - (sent.current[kind] ?? -Infinity) < 3000) return;
    sent.current[kind] = Date.now();
    setPending(previous => ({ ...previous, [kind]: mood ? labels[mood] : labels[kind as 'done' | 'help'] }));
    publish(rt, 'signal', { kind, ...(mood ? { mood } : {}) });
  };
  return <Popover label="Quick signals" side="top" open={open} onOpenChange={setOpen}
    trigger={<IconButton label="Quick signals"><Icon.Signals aria-hidden /></IconButton>}>
    <div className="learner-signals-header">
      <h3>Quick signals</h3>
      <IconButton label="Close quick signals" variant="ghost" onClick={() => setOpen(false)}><X aria-hidden /></IconButton>
    </div>
    <div className="learner-signal-actions">
      <div className="learner-signal-tasks">
        <Button disabled={disabled('done')} onClick={() => send('done')}>{labels.done}</Button>
        <Button disabled={disabled('help')} onClick={() => send('help')}>{labels.help}</Button>
      </div>
      <div className="learner-signal-moods">
        {moodKeys.map((mood) =>
          <IconButton key={mood} label={labels[mood]} disabled={disabled('mood')} onClick={() => send('mood', mood)}>
            <MoodEmoji mood={mood} decorative />
          </IconButton>)}
      </div>
    </div>
    {Object.entries(pending).map(([kind, label]) => <p key={kind} role="status" data-testid={`signal-pending-${kind}`}>Waiting for acknowledgement: {label}</p>)}
  </Popover>;
}

export function playSignalChime() {
  if (typeof AudioContext !== 'function') return;
  const context = new AudioContext();
  const tone = context.createOscillator(), gain = context.createGain();
  tone.type = 'sine'; tone.frequency.value = 660;
  gain.gain.setValueAtTime(0, context.currentTime);
  gain.gain.linearRampToValueAtTime(.035, context.currentTime + .025);
  gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + .22);
  tone.connect(gain).connect(context.destination);
  tone.onended = () => { tone.disconnect(); gain.disconnect(); void context.close().catch(() => undefined); };
  void context.resume().then(() => { tone.start(); tone.stop(context.currentTime + .25); }).catch(() => { void context.close(); });
}

export function SignalInbox({ rt }: { rt: SessionRuntime }) {
  const [history, setHistory] = useState<Signal[]>([]);
  const sequence = useRef(0);
  const sounds = useStore(rt.boardStore, state => state.signalSound);
  useEffect(() => rt.transport.onMessage(msg => {
    if (msg.type !== 'ephemeral' || msg.payload.topic !== 'signal') return;
    const { kind, mood, displayName } = msg.payload.data;
    const moodKey = moodKeys.find((key) => key === mood);
    const entry = { id: ++sequence.current, name: typeof displayName === 'string' ? displayName : 'Learner', receivedAt: new Date(), acknowledged: false };
    let signal: Signal;
    if (kind === 'mood' && moodKey) signal = { ...entry, kind, mood: moodKey };
    else if (kind === 'done' || kind === 'help') signal = { ...entry, kind };
    else return;
    setHistory(previous => [signal, ...previous].slice(0, 20));
    if (rt.boardStore.getState().signalSound) playSignalChime();
  }), [rt]);
  const acknowledge = (kind: Kind) => {
    publish(rt, 'signal_ack', { kind });
    setHistory(previous => previous.map(signal => signal.kind === kind ? { ...signal, acknowledged: true } : signal));
  };
  const latest = history.find(signal => !signal.acknowledged);
  const unread = history.filter(s => !s.acknowledged).length;
  return <div className="session-signal-inbox">
    {latest && <div role="status" className="session-signal-chip">
      <SignalIcon signal={latest} />
      <span className="session-signal-label">{latest.name}{latest.kind !== 'mood' && ` · ${labels[latest.kind]}`}</span>
      <Button onClick={() => acknowledge(latest.kind)}>Got it</Button>
    </div>}
    <Popover label="Signal history" contentClassName="signal-history-popover" trigger={
      <IconButton label="Signal history" className="signal-history-btn">
        <Icon.Signals aria-hidden />
        {unread > 0 && <span className="signal-badge" aria-hidden>{unread}</span>}
      </IconButton>
    }>
      <header className="signal-history-header">
        <h3>Recent signals</h3>
        {unread > 0 && <span>{unread} new</span>}
      </header>
      {!history.length && <p className="signal-history-empty">No signals yet.</p>}
      <ol className="signal-history-list" aria-label="Signal history">{history.map(signal => <li key={signal.id} data-pending={!signal.acknowledged}>
        <SignalIcon signal={signal} />
        <div className="signal-history-detail">
          <strong>{signal.name}</strong>
          {signal.kind !== 'mood' && <span>{labels[signal.kind]}</span>}
          <time dateTime={signal.receivedAt.toISOString()}>{signalTime.format(signal.receivedAt)}</time>
        </div>
        {signal.acknowledged
          ? <span className="signal-history-seen"><Check size={15} aria-hidden /> Acknowledged</span>
          : <Button onClick={() => acknowledge(signal.kind)}>Got it</Button>}
      </li>)}</ol>
      <footer className="signal-history-footer">Signal sounds {sounds ? 'on' : 'off'}. Change in Media settings.</footer>
    </Popover>
  </div>;
}
