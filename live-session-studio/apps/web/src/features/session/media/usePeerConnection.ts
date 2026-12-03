import { useEffect, useRef, useState } from 'react';
import type { Role } from '@live-session-studio/protocol';
import { getIceServers } from '../api';
import type { SessionRuntime } from '../RoomPages';
import { PeerConnection, type RtcTopic } from './PeerConnection';
import type { MediaDevices, MediaState } from './useMediaDevices';

const rtcTopics = new Set<string>(['rtc_offer', 'rtc_answer', 'rtc_ice', 'rtc_hangup']);
type Diagnostics = { candidate: string; rttMs: number | null; kbps: number | null };

export function usePeerConnection(rt: SessionRuntime | null, role: Role | undefined, media: MediaDevices) {
  const controller = useRef<PeerConnection | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteState, setRemoteState] = useState<MediaState | null>(null);
  const [state, setState] = useState<RTCPeerConnectionState>('new');
  const [peerPresence, setPeerPresence] = useState<number | null>(null);
  const [stats, setStats] = useState<Diagnostics | null>(null);
  const debug = new URLSearchParams(window.location.search).get('debug') === '1';

  useEffect(() => {
    if (!rt || !role || typeof RTCPeerConnection !== 'function') return;
    const peer = new PeerConnection({
      role,
      iceServers: () => getIceServers(rt.transport.getRoomToken()),
      onRemote: setRemoteStream,
      onState: setState,
      send: (topic, data) => rt.send(role, 'ephemeral', { topic, data }),
    });
    controller.current = peer;
    const offStatus = rt.transport.onStatus(({ status }) => {
      peer.setOnline(status === 'open');
      if (status !== 'open') {
        setPeerPresence(null);
        setRemoteState(null);
      }
    });
    const offMessage = rt.transport.onMessage((message) => {
      if (message.type === 'peer' && message.payload.role !== role) {
        const present = message.payload.state === 'connected';
        peer.setRemotePresent(present, present);
        setPeerPresence((previous) => present ? (previous ?? 0) + 1 : null);
        if (!present) setRemoteState(null);
      } else if (message.type === 'ephemeral') {
        const { topic, data } = message.payload;
        if (rtcTopics.has(topic)) peer.receive(topic as RtcTopic, data);
        else if (topic === 'media_state_peer' && typeof data.mic === 'boolean' && typeof data.camera === 'boolean') {
          setRemoteState({ mic: data.mic, camera: data.camera });
        }
      }
    });
    return () => {
      offStatus();
      offMessage();
      peer.close();
      controller.current = null;
    };
  }, [rt, role]);

  useEffect(() => { controller.current?.setLocal(media.stream); }, [rt, role, media.stream]);

  const mic = Boolean(media.stream?.getAudioTracks().length && media.enabled.mic);
  const camera = Boolean(media.stream?.getVideoTracks().length && media.enabled.camera);
  useEffect(() => {
    if (rt && role && peerPresence !== null) rt.send(role, 'ephemeral', { topic: 'media_state_peer', data: { mic, camera } });
  }, [rt, role, peerPresence, mic, camera]);

  useEffect(() => {
    if (!debug) return;
    let closed = false;
    let previous: { bytes: number; time: number } | undefined;
    const sample = async () => {
      const report = await controller.current?.stats();
      if (!report || closed) return;
      let candidate = '—';
      let rttMs: number | null = null;
      let bytes = 0;
      let time = 0;
      report.forEach((entry: Record<string, unknown>) => {
        if (entry.type === 'transport' && typeof entry.selectedCandidatePairId === 'string') {
          const pair = report.get(entry.selectedCandidatePairId) as Record<string, unknown> | undefined;
          if (typeof pair?.currentRoundTripTime === 'number') rttMs = Math.round(pair.currentRoundTripTime * 1000);
          if (typeof pair?.localCandidateId === 'string') {
            const local = report.get(pair.localCandidateId) as Record<string, unknown> | undefined;
            if (typeof local?.candidateType === 'string') candidate = local.candidateType;
          }
        }
        if (entry.type === 'inbound-rtp' && typeof entry.bytesReceived === 'number' && typeof entry.timestamp === 'number') {
          bytes += entry.bytesReceived;
          time = Math.max(time, entry.timestamp);
        }
      });
      const kbps = previous && bytes >= previous.bytes && time > previous.time
        ? Math.round((bytes - previous.bytes) * 8 / (time - previous.time)) : null;
      previous = { bytes, time };
      setStats({ candidate, rttMs, kbps });
    };
    const timer = window.setInterval(() => { void sample().catch(() => undefined); }, 1000);
    return () => { closed = true; window.clearInterval(timer); };
  }, [debug]);

  return { remoteStream, remoteState, state, debug, stats };
}

export type SessionMedia = { devices: MediaDevices; peer: ReturnType<typeof usePeerConnection> };
