import { useEffect, useRef, useState } from 'react';
import { Smile, Meh, Frown, Moon } from 'lucide-react';
import { useStore } from 'zustand';
import { Icon } from '../../ui/icons';
import { Button, IconButton, Popover } from '../../ui/primitives';
import type { SessionRuntime } from './RoomPages';
import { publish } from './TrainerBoardControls';

type Kind = 'done' | 'help' | 'mood';
type Signal = { id: number; kind: Kind; label: string; name: string; acknowledged: boolean };
const labels = { done: "I'm done", help: 'I need help', happy: 'Happy', okay: 'Okay', sad: 'Sad', tired: 'Tired' };
const moods = { happy: Smile, okay: Meh, sad: Frown, tired: Moon };

export function LearnerSignals({ rt }: { rt: SessionRuntime }) {
  const [pending, setPending] = useState<Partial<Record<Kind, string>>>({});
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
  const send = (kind: Kind, mood?: keyof typeof moods) => {
    if (disabled(kind) || Date.now() - (sent.current[kind] ?? -Infinity) < 3000) return;
    sent.current[kind] = Date.now();
    setPending(previous => ({ ...previous, [kind]: mood ? labels[mood] : labels[kind as 'done' | 'help'] }));
    publish(rt, 'signal', { kind, ...(mood ? { mood } : {}) });
  };
  return <Popover label="Quick signals" side="top" trigger={<IconButton label="Quick signals"><Icon.Signals aria-hidden /></IconButton>}>
    <div className="teaching-tool-grid">
      <Button disabled={disabled('done')} onClick={() => send('done')}>{labels.done}</Button>
      <Button disabled={disabled('help')} onClick={() => send('help')}>{labels.help}</Button>
      {(Object.entries(moods) as [keyof typeof moods, typeof Smile][]).map(([mood, Icon]) =>
        <IconButton key={mood} label={labels[mood]} disabled={disabled('mood')} onClick={() => send('mood', mood)}><Icon aria-hidden /></IconButton>)}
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
    if (kind !== 'done' && kind !== 'help' && kind !== 'mood') return;
    const label = kind === 'mood' ? labels[mood as keyof typeof moods] : labels[kind];
    if (!label) return;
    const signal: Signal = { id: ++sequence.current, kind, label, name: typeof displayName === 'string' ? displayName : 'Learner', acknowledged: false };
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
    {latest && <div role="status" className="session-signal-chip"><span>{latest.name} · {latest.label}</span>
      <Button onClick={() => acknowledge(latest.kind)}>Got it</Button></div>}
    <Popover label="Signal history" trigger={
      <IconButton label="Signal history" className="signal-history-btn">
        <Icon.Signals aria-hidden />
        {unread > 0 && <span className="signal-badge" aria-hidden>{unread}</span>}
      </IconButton>
    }>
      <h3>Recent signals</h3>
      {!history.length && <p>No signals yet.</p>}
      <ol aria-label="Signal history">{history.map(signal => <li key={signal.id}>
        {signal.name} · {signal.label} {signal.acknowledged ? '— Acknowledged' : <Button onClick={() => acknowledge(signal.kind)}>Got it</Button>}
      </li>)}</ol>
      <p>Signal sounds {sounds ? 'on' : 'off'}. Change this in Media settings.</p>
    </Popover>
  </div>;
}
