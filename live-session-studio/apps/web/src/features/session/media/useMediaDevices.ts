import { useCallback, useEffect, useRef, useState } from 'react';

export type DeviceError = 'denied' | 'missing' | 'busy' | 'unsupported' | 'failed';
export type MediaState = { mic: boolean; camera: boolean };

export function classifyMediaError(error: unknown): DeviceError {
  if (!error || typeof error !== 'object' || !('name' in error)) return 'failed';
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return 'denied';
  if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') return 'missing';
  if (error.name === 'NotReadableError' || error.name === 'AbortError') return 'busy';
  return 'failed';
}

export function useMediaDevices(active: boolean) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [error, setError] = useState<DeviceError | null>(null);
  const [pending, setPending] = useState(false);
  const [preferred, setPreferred] = useState({ audioinput: '', videoinput: '' });
  const [enabled, setEnabled] = useState<MediaState>({ mic: true, camera: true });
  const [retryCount, setRetryCount] = useState(0);
  const actual = useRef<MediaStream | null>(null);
  const flags = useRef(enabled);

  useEffect(() => {
    if (!active) {
      setStream(null);
      actual.current?.getTracks().forEach((track) => track.stop());
      actual.current = null;
      return;
    }
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      setError('unsupported');
      return;
    }
    let canceled = false;
    const refresh = () => {
      void media.enumerateDevices().then((list) => {
        if (!canceled) setDevices(list.filter(({ kind }) => kind === 'audioinput' || kind === 'videoinput'));
      }).catch(() => undefined);
    };
    media.addEventListener('devicechange', refresh);
    refresh();
    setPending(true);
    setError(null);
    void media.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 },
        ...(preferred.videoinput ? { deviceId: { exact: preferred.videoinput } } : {}) },
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true,
        ...(preferred.audioinput ? { deviceId: { exact: preferred.audioinput } } : {}) },
    }).then((next) => {
      if (canceled) {
        next.getTracks().forEach((track) => track.stop());
        return;
      }
      next.getAudioTracks().forEach((track) => { track.enabled = flags.current.mic; });
      next.getVideoTracks().forEach((track) => { track.enabled = flags.current.camera; });
      actual.current?.getTracks().forEach((track) => track.stop());
      actual.current = next;
      setStream(next);
      refresh();
    }).catch((failure: unknown) => { if (!canceled) setError(classifyMediaError(failure)); })
      .finally(() => { if (!canceled) setPending(false); });
    return () => {
      canceled = true;
      media.removeEventListener('devicechange', refresh);
    };
  }, [active, preferred, retryCount]);

  useEffect(() => () => {
    actual.current?.getTracks().forEach((track) => track.stop());
    actual.current = null;
  }, []);

  const toggle = useCallback((kind: keyof MediaState) => {
    const value = !flags.current[kind];
    const next = { ...flags.current, [kind]: value };
    flags.current = next;
    setEnabled(next);
    const tracks = kind === 'mic' ? actual.current?.getAudioTracks() : actual.current?.getVideoTracks();
    tracks?.forEach((track) => { track.enabled = value; });
  }, []);

  return { stream, devices, error, pending, preferred, enabled, toggle,
    select: (kind: 'audioinput' | 'videoinput', value: string) => setPreferred((previous) => ({ ...previous, [kind]: value })),
    retry: () => setRetryCount((value) => value + 1),
  };
}

export type MediaDevices = ReturnType<typeof useMediaDevices>;
