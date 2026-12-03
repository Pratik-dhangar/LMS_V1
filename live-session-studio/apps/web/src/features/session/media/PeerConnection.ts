import type { Role } from '@live-session-studio/protocol';

export type RtcTopic = 'rtc_offer' | 'rtc_answer' | 'rtc_ice' | 'rtc_hangup';
type Recovery = 'restart' | 'recreate';
type SignalData = Record<string, unknown>;
type Options = {
  role: Role;
  iceServers: () => Promise<RTCIceServer[]>;
  createPeer?: (config: RTCConfiguration) => RTCPeerConnection;
  send: (topic: RtcTopic, data: SignalData) => void;
  onRemote: (stream: MediaStream | null) => void;
  onState: (state: RTCPeerConnectionState) => void;
};

function isCandidate(value: unknown): value is RTCIceCandidateInit {
  return Boolean(value && typeof value === 'object' && 'candidate' in value && typeof value.candidate === 'string');
}

export class PeerConnection {
  private pc: RTCPeerConnection | null = null;
  private online = false;
  private socketGeneration = 0;
  private remotePresent = false;
  private epoch = 0;
  private connectionId = '';
  private local: MediaStream | null = null;
  private remote: MediaStream | null = null;
  private incoming = new Map<string, RTCIceCandidateInit[]>();
  private pending: RTCIceCandidateInit[] = [];
  private recoveryTimer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<void> = Promise.resolve();
  private senders: Partial<Record<'audio' | 'video', RTCRtpSender>> = {};

  constructor(private readonly options: Options) {}

  idle(): Promise<void> { return this.queue; }

  setOnline(online: boolean): void {
    if (online === this.online) return;
    this.online = online;
    this.socketGeneration += 1;
    if (!online) {
      this.remotePresent = false;
      this.teardown();
    }
  }

  setRemotePresent(present: boolean, renew = false): void {
    if (present === this.remotePresent && !renew) return;
    this.remotePresent = present;
    if (!present) this.teardown();
    else if (this.options.role === 'trainer' && this.online) {
      this.enqueue(async () => { if (this.remotePresent && (!this.pc || renew)) await this.newOffer(); });
    }
  }

  setLocal(stream: MediaStream | null): void {
    this.local = stream;
    this.enqueue(() => this.replaceTracks());
  }

  setPeerState(state: RTCPeerConnectionState): void {
    this.options.onState(state);
    if (this.recoveryTimer !== undefined) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = undefined;
    if (state !== 'failed' && state !== 'disconnected') return;
    const epoch = this.epoch;
    const recover = () => this.enqueue(async () => {
      if (epoch === this.epoch) await this.recover(state === 'failed' ? 'recreate' : 'restart');
    });
    if (state === 'failed') recover();
    else this.recoveryTimer = setTimeout(recover, 3000);
  }

  receive(topic: RtcTopic, data: SignalData): void {
    if (!this.online) return;
    const epoch = this.epoch;
    const generation = this.socketGeneration;
    this.enqueue(async () => {
      // The offer or answer ahead in the queue can itself replace the connection.
      if (!this.online || generation !== this.socketGeneration) return;
      if (topic === 'rtc_hangup') {
        if (epoch !== this.epoch) return;
        if (this.options.role === 'trainer' && (data.recover === 'restart' || data.recover === 'recreate')) {
          await this.recover(data.recover);
        } else if (typeof data.connectionId !== 'string' || data.connectionId === this.connectionId) {
          this.teardown();
        }
        return;
      }

      const id = data.connectionId;
      if (typeof id !== 'string' || !id || id.length > 80) return;
      if (topic === 'rtc_ice') {
        if (isCandidate(data.candidate)) await this.addIce(id, data.candidate);
        return;
      }

      if (typeof data.sdp !== 'string') return;
      if (topic === 'rtc_offer' && this.options.role === 'learner') {
        const pc = this.pc && id === this.connectionId ? this.pc : await this.create(id);
        if (!pc) return;
        await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        await this.flushIce(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (this.pc === pc) this.options.send('rtc_answer', { connectionId: id, sdp: answer.sdp });
      } else if (topic === 'rtc_answer' && this.options.role === 'trainer' && id === this.connectionId && this.pc?.signalingState === 'have-local-offer') {
        const pc = this.pc;
        await pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
        await this.flushIce(pc);
      }
    });
  }

  async stats(): Promise<RTCStatsReport | undefined> { return this.pc?.getStats(); }

  close(): void {
    this.online = false;
    this.socketGeneration += 1;
    this.remotePresent = false;
    this.teardown();
  }

  private enqueue(run: () => Promise<void>): void {
    this.queue = this.queue.then(run).catch(() => {
      if (this.online) this.options.onState('failed');
    });
  }

  private async create(id: string): Promise<RTCPeerConnection | null> {
    const early = this.incoming.get(id) ?? [];
    this.teardown();
    const epoch = this.epoch;
    const iceServers = await this.options.iceServers();
    if (epoch !== this.epoch || !this.online) return null;
    const pc = this.options.createPeer?.({ iceServers }) ?? new RTCPeerConnection({ iceServers });
    this.pc = pc;
    this.connectionId = id;
    this.pending = early;
    this.options.onState('connecting');
    pc.onicecandidate = (event) => {
      if (this.pc === pc && event.candidate) this.options.send('rtc_ice', { connectionId: id, candidate: event.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => { if (this.pc === pc) this.setPeerState(pc.connectionState); };
    pc.ontrack = ({ track }) => {
      if (this.pc !== pc) return;
      if (!this.remote) this.remote = new MediaStream();
      this.remote.addTrack(track);
      this.options.onRemote(this.remote);
    };
    // Learners adopt the transceivers from the trainer's offer when answering.
    if (this.options.role === 'trainer') {
      for (const kind of ['audio', 'video'] as const) this.senders[kind] = pc.addTransceiver(kind, { direction: 'sendrecv' }).sender;
      await this.replaceTracks();
    }
    return this.pc === pc ? pc : null;
  }

  private async replaceTracks(): Promise<void> {
    if (!this.pc) return;
    for (const kind of ['audio', 'video'] as const) {
      const sender = this.senders[kind];
      const next = this.local?.getTracks().find((track) => track.kind === kind) ?? null;
      if (sender && sender.track !== next) await sender.replaceTrack(next);
    }
  }

  private async newOffer(): Promise<void> {
    const pc = await this.create(crypto.randomUUID());
    if (pc) await this.offer(pc);
  }

  private async offer(pc: RTCPeerConnection, restart = false): Promise<void> {
    const proposal = await pc.createOffer(restart ? { iceRestart: true } : undefined);
    await pc.setLocalDescription(proposal);
    if (this.pc === pc) this.options.send('rtc_offer', { connectionId: this.connectionId, sdp: proposal.sdp });
  }

  private async recover(kind: Recovery): Promise<void> {
    if (!this.online) return;
    if (this.options.role === 'learner') {
      if (kind === 'recreate') this.teardown();
      this.options.send('rtc_hangup', { recover: kind });
    } else if (kind === 'restart' && this.pc) {
      if (this.pc.signalingState !== 'stable') return;
      this.pc.restartIce();
      await this.offer(this.pc, true);
    } else if (this.remotePresent) {
      await this.newOffer();
    }
  }

  private async addIce(id: string, candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || this.connectionId !== id) {
      if (this.options.role === 'learner' && (this.incoming.has(id) || this.incoming.size < 4)) {
        const saved = this.incoming.get(id) ?? [];
        if (saved.length < 64) this.incoming.set(id, [...saved, candidate]);
      }
    } else if (this.pc.remoteDescription) await this.pc.addIceCandidate(candidate);
    else if (this.pending.length < 128) this.pending.push(candidate);
  }

  private async flushIce(pc: RTCPeerConnection): Promise<void> {
    if (this.options.role === 'learner') {
      for (const transceiver of pc.getTransceivers()) {
        const { kind } = transceiver.receiver.track;
        if (kind !== 'audio' && kind !== 'video') continue;
        transceiver.direction = 'sendrecv';
        this.senders[kind] = transceiver.sender;
      }
      await this.replaceTracks();
    }
    const candidates = this.pending;
    this.pending = [];
    for (const candidate of candidates) if (this.pc === pc) await pc.addIceCandidate(candidate);
  }

  private teardown(): void {
    this.epoch += 1;
    if (this.recoveryTimer !== undefined) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = undefined;
    const pc = this.pc;
    this.pc = null;
    if (pc) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    this.senders = {};
    this.connectionId = '';
    this.pending = [];
    this.incoming.clear();
    this.remote = null;
    this.options.onRemote(null);
    this.options.onState('closed');
  }
}
