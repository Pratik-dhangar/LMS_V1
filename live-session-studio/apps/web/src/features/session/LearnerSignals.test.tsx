import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ProtocolMessage } from '@live-session-studio/protocol';
import { createBoardStore } from '../board/boardStore';
import type { SessionRuntime } from './RoomPages';
import { LearnerSignals, SignalInbox } from './LearnerSignals';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function runtime(role: 'trainer' | 'learner' = 'trainer') {
  const listeners = new Set<(message: ProtocolMessage) => void>();
  const rt = { boardStore: createBoardStore({ withDemoObjects: false, role }), send: vi.fn(), transport: {
    onMessage: (callback: (message: ProtocolMessage) => void) => { listeners.add(callback); return () => { listeners.delete(callback); }; },
  } } as unknown as SessionRuntime;
  const emit = (topic: string, data: Record<string, unknown>) => act(() => listeners.forEach(fn => fn({ v: 1, type: 'ephemeral', ts: 0, payload: { topic, data } })));
  return { rt, emit };
}

it('keeps signals pending until ACK and enforces per-kind cooldown after an early ACK', () => {
  vi.useFakeTimers();
  const { rt, emit } = runtime('learner');
  render(<LearnerSignals rt={rt} />);
  fireEvent.click(screen.getByRole('button', { name: 'Quick signals' }));
  const help = screen.getByRole('button', { name: 'I need help' });
  fireEvent.click(help);
  expect(rt.send).toHaveBeenCalledWith('learner', 'ephemeral', { topic: 'signal', data: { kind: 'help' } });
  expect(help).toBeDisabled();
  act(() => vi.advanceTimersByTime(3500));
  expect(help).toBeDisabled();
  emit('signal_ack', { kind: 'help' });
  expect(help).toBeEnabled();
  fireEvent.click(help); emit('signal_ack', { kind: 'help' });
  expect(help).toBeDisabled();
  const done = screen.getByRole('button', { name: "I'm done" });
  expect(done).toBeEnabled();
  act(() => vi.advanceTimersByTime(3200));
  expect(help).toBeEnabled();
});

it('retains only the last 20 signals, acknowledges by kind, and honours the chime mute setting', async () => {
  const frequency = { value: 0 }, gain = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
  const output = { gain, connect: vi.fn(), disconnect: vi.fn() };
  const tone = { frequency, connect: vi.fn(() => output), start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(), onended: null };
  const context = vi.fn(() => ({ createOscillator: () => tone, createGain: () => output, currentTime: 0, destination: {}, resume: () => Promise.resolve(), close: () => Promise.resolve() }));
  vi.stubGlobal('AudioContext', context);
  const { rt, emit } = runtime();
  render(<SignalInbox rt={rt} />);
  emit('signal', { kind: 'help', displayName: 'First' });
  expect(context).toHaveBeenCalledTimes(1);
  await act(async () => {});
  expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(.035, .025);
  act(() => rt.boardStore.getState().setSignalSound(false));
  for (let i = 0; i < 20; i++) emit('signal', { kind: 'done', displayName: `Learner ${i}` });
  expect(context).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Signal history' }));
  const history = screen.getByRole('list', { name: 'Signal history' });
  expect(within(history).getAllByRole('listitem')).toHaveLength(20);
  expect(history).not.toHaveTextContent('First');
  expect(within(history).getAllByRole('listitem')[0]).toHaveTextContent('Learner 19');
  fireEvent.click(within(history).getAllByRole('button', { name: 'Got it' })[0]!);
  expect(rt.send).toHaveBeenCalledWith('trainer', 'ephemeral', { topic: 'signal_ack', data: { kind: 'done' } });
  expect(within(history).queryByRole('button', { name: 'Got it' })).toBeNull();
});
