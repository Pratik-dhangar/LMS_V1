import { useEffect, useRef, useState } from 'react';

const sequences = [
  [[130.8, 196, 261.6], [110, 164.8, 261.6], [87.3, 174.6, 220], [98, 146.8, 196]],
  [[146.8, 220, 293.7], [123.5, 185, 293.7], [98, 196, 246.9], [110, 164.8, 220]],
  [[110, 164.8, 220], [130.8, 196, 263.6], [146.8, 220, 293.7], [98, 146.8, 196]],
] as const;

export function useBoardMusic(command: Record<string, unknown> | undefined) {
  const playing = Boolean(command && command.action !== 'stop');
  const track = Number(command?.track) || 1;
  const volume = typeof command?.volume === 'number' ? Math.min(1, Math.max(0, command.volume)) : 0.35;
  const audio = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (!playing || typeof AudioContext !== 'function') return;
    const context = new AudioContext();
    audio.current = context;
    const output = context.createGain();
    gainRef.current = output;
    output.gain.value = 0;
    output.connect(context.destination);
    const chords = sequences[track - 1] ?? sequences[0];
    const nodes = new Set<OscillatorNode>();
    const schedule = (offset: number) => {
      for (const [index, chord] of chords.entries()) {
        const start = offset + index * 2.8;
        for (const frequency of chord) {
          const tone = context.createOscillator();
          const envelope = context.createGain();
          tone.type = 'sine';
          tone.frequency.value = frequency;
          envelope.gain.setValueAtTime(0, start);
          envelope.gain.linearRampToValueAtTime(.18, start + .35);
          envelope.gain.exponentialRampToValueAtTime(.002, start + 2.6);
          tone.connect(envelope).connect(output);
          nodes.add(tone);
          tone.onended = () => { nodes.delete(tone); tone.disconnect(); envelope.disconnect(); };
          tone.start(start);
          tone.stop(start + 2.8);
        }
      }
    };
    let nextAt = context.currentTime + .05;
    const queue = () => {
      if (context.state === 'running' && nextAt - context.currentTime < 1) {
        nextAt = Math.max(nextAt, context.currentTime + .05);
        schedule(nextAt);
        nextAt += chords.length * 2.8;
      }
    };
    const onState = () => { setBlocked(context.state === 'suspended'); queue(); };
    context.addEventListener('statechange', onState);
    onState();
    const timer = window.setInterval(queue, 500);
    return () => {
      window.clearInterval(timer);
      context.removeEventListener('statechange', onState);
      for (const node of nodes) node.stop();
      gainRef.current = null;
      audio.current = null;
      void context.close().catch(() => undefined);
    };
  }, [playing, track]);

  useEffect(() => {
    const output = gainRef.current;
    if (output) output.gain.setTargetAtTime(volume * 0.16, output.context.currentTime, .08);
  }, [playing, track, volume]);

  const enable = () => { void audio.current?.resume().catch(() => undefined); };
  return { playing, blocked, enable };
}

export function playStickerPop() {
  if (typeof AudioContext !== 'function') return;
  const context = new AudioContext();
  const source = context.createBufferSource();
  const duration = .12;
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  source.buffer = buffer;
  const shape = context.createBiquadFilter();
  shape.type = 'lowpass';
  const gain = context.createGain();
  const start = context.currentTime;
  shape.frequency.setValueAtTime(4400, start);
  shape.frequency.exponentialRampToValueAtTime(500, start + .08);
  gain.gain.setValueAtTime(.3, start);
  gain.gain.exponentialRampToValueAtTime(.001, start + duration);
  source.connect(shape).connect(gain).connect(context.destination);
  source.onended = () => { void context.close().catch(() => undefined); };
  source.start(start);
  void context.resume().catch(() => { void context.close().catch(() => undefined); });
}
