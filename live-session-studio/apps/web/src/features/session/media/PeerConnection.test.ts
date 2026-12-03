import { describe, expect, it, vi } from 'vitest';
import { PeerConnection, type RtcTopic } from './PeerConnection';
import { classifyMediaError } from './useMediaDevices';

class FakePeer {
  signalingState: RTCSignalingState = 'stable';
  remoteDescription: RTCSessionDescriptionInit | null = null;
  sender = { track: null, replaceTrack: vi.fn(async () => {}) };
  channels = (['audio', 'video'] as const).map((kind) => ({ receiver: { track: { kind } }, sender: this.sender }));
  addTransceiver = vi.fn(() => ({ sender: this.sender }));
  getTransceivers = () => this.channels;
  addIceCandidate = vi.fn(async (_candidate: RTCIceCandidateInit) => {});
  restartIce = vi.fn();
  close = vi.fn();
  createOffer = vi.fn(async (_options?: RTCOfferOptions) => ({ type: 'offer', sdp: 'offer-sdp' }) as const);
  createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'answer-sdp' }) as const);
  setRemoteDescription = vi.fn(async (description: RTCSessionDescriptionInit) => {
    this.remoteDescription = description;
    this.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
  });
  setLocalDescription = vi.fn(async (description: RTCSessionDescriptionInit) => {
    this.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
  });
}

function setup(role: 'trainer' | 'learner') {
  const created: FakePeer[] = [];
  const send = vi.fn<(topic: RtcTopic, data: Record<string, unknown>) => void>();
  const onRemote = vi.fn();
  const iceServers = vi.fn(async () => []);
  const peer = new PeerConnection({ role, iceServers, send, onRemote, onState: vi.fn(), createPeer: () => {
    const pc = new FakePeer();
    created.push(pc);
    return pc as unknown as RTCPeerConnection;
  } });
  peer.setOnline(true);
  return { peer, created, send, onRemote, iceServers };
}

describe('WebRTC signaling', () => {
  it('only offers from the trainer after the learner is connected', async () => {
    const t = setup('trainer');
    const l = setup('learner');
    expect(t.created).toHaveLength(0);
    t.peer.setRemotePresent(true);
    l.peer.setRemotePresent(true);
    await Promise.all([t.peer.idle(), l.peer.idle()]);
    expect(t.send).toHaveBeenCalledWith('rtc_offer', expect.objectContaining({ sdp: 'offer-sdp' }));
    expect(l.created).toHaveLength(0);
    const data = t.send.mock.calls[0]![1];
    l.peer.receive('rtc_offer', data);
    await l.peer.idle();
    expect(l.send).toHaveBeenCalledWith('rtc_answer', { connectionId: data.connectionId, sdp: 'answer-sdp' });
    expect(l.created[0]!.createOffer).not.toHaveBeenCalled();
    t.peer.close();
    l.peer.close();
  });

  it('queues candidates until the learner has applied the remote offer', async () => {
    const { peer, created } = setup('learner');
    const candidate = { candidate: 'candidate:1', sdpMid: '0' };
    peer.receive('rtc_ice', { connectionId: 'first', candidate });
    await peer.idle();
    expect(created).toHaveLength(0);
    peer.receive('rtc_offer', { connectionId: 'first', sdp: 'fake' });
    await peer.idle();
    const pc = created[0]!;
    expect(pc.addIceCandidate).toHaveBeenCalledWith(candidate);
    expect(pc.setRemoteDescription.mock.invocationCallOrder[0]!).toBeLessThan(pc.addIceCandidate.mock.invocationCallOrder[0]!);
    peer.receive('rtc_hangup', { connectionId: 'first' });
    await peer.idle();
    expect(pc.close).toHaveBeenCalledOnce();
  });

  it('waits three seconds to restart ICE, fetches fresh ICE configuration on failure, and tears down on disconnect', async () => {
    vi.useFakeTimers();
    try {
      const { peer, created, send, iceServers, onRemote } = setup('trainer');
      peer.setRemotePresent(true);
      await peer.idle();
      const pc = created[0]!;
      peer.receive('rtc_answer', { ...send.mock.calls[0]![1], sdp: 'answer' });
      await peer.idle();
      peer.setPeerState('disconnected');
      await vi.advanceTimersByTimeAsync(2999);
      expect(pc.restartIce).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await peer.idle();
      expect(pc.restartIce).toHaveBeenCalledOnce();
      expect(pc.createOffer).toHaveBeenLastCalledWith({ iceRestart: true });
      peer.setPeerState('failed');
      await peer.idle();
      expect(pc.close).toHaveBeenCalledOnce();
      expect(iceServers).toHaveBeenCalledTimes(2);
      peer.setRemotePresent(false);
      expect(created[1]!.close).toHaveBeenCalledOnce();
      expect(onRemote).toHaveBeenLastCalledWith(null);
    } finally {
      vi.useRealTimers();
    }
  });

  it('requests a restart without offering from the learner', async () => {
    const { peer, send } = setup('learner');
    peer.receive('rtc_offer', { connectionId: 'one', sdp: 'offer' });
    await peer.idle();
    peer.setPeerState('failed');
    await peer.idle();
    expect(send.mock.calls.map(([topic]) => topic)).toEqual(['rtc_answer', 'rtc_hangup']);
    expect(send).toHaveBeenLastCalledWith('rtc_hangup', { recover: 'recreate' });
  });
});

describe('media errors', () => {
  it.each([['NotAllowedError', 'denied'], ['NotFoundError', 'missing'], ['NotReadableError', 'busy']])(
    'maps %s to %s', (name, label) => expect(classifyMediaError(new DOMException('', name))).toBe(label),
  );
});
