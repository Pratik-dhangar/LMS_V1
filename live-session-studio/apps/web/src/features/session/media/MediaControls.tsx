import { useEffect, useRef, useState } from 'react';
import { Maximize2, MicOff, Minimize2, Settings, UserRound, VideoOff } from 'lucide-react';
import { Button, Dialog, IconButton, Popover, Toggle } from '../../../ui/primitives';
import type { SessionMedia } from './usePeerConnection';
import type { DeviceError, MediaDevices, MediaState } from './useMediaDevices';

const copy = {
  settings: 'Media settings',
  camera: 'Camera',
  microphone: 'Microphone',
  defaultDevice: 'System default',
  loading: 'Connecting video…',
  muted: 'Microphone muted',
  off: 'Camera off',
  pending: 'Waiting for media permissions…',
  retry: 'Try again',
  candidate: 'ICE candidate',
  rtt: 'Round-trip time',
  bitrate: 'Incoming bitrate',
  diagnostics: 'WebRTC diagnostics',
  errors: {
    denied: 'Camera or microphone permission was denied.',
    missing: 'A camera or microphone is unavailable.',
    busy: 'The camera or microphone is in use.',
    unsupported: 'Media access requires a supported browser on HTTPS or localhost.',
    failed: 'The camera or microphone couldn’t be started.',
  } satisfies Record<DeviceError, string>,
} as const;

export function MediaSettings({ devices, signalSound }: { devices: MediaDevices; signalSound?: { enabled: boolean; onChange: (enabled: boolean) => void } }) {
  return <Popover label={copy.settings} side="top" trigger={<IconButton label={copy.settings}><Settings aria-hidden /></IconButton>}>
    {(['videoinput', 'audioinput'] as const).map((kind) => {
      const label = kind === 'videoinput' ? copy.camera : copy.microphone;
      return <label className="session-pop-row" key={kind}>{label}<select value={devices.preferred[kind]}
        onChange={(event) => devices.select(kind, event.target.value)}>
        <option value="">{copy.defaultDevice}</option>
        {devices.devices.filter((device) => device.kind === kind && device.deviceId && device.deviceId !== 'default').map((device, index) => (
          <option key={device.deviceId} value={device.deviceId}>{device.label || `${label} ${index + 1}`}</option>
        ))}
      </select></label>;
    })}
    {signalSound && <label className="session-pop-row">Signal sounds<Toggle label="Signal sounds" checked={signalSound.enabled} onCheckedChange={signalSound.onChange} /></label>}
    {devices.pending && <p role="status">{copy.pending}</p>}
    {devices.error && <><p role="alert">{copy.errors[devices.error]}</p><Button onClick={devices.retry}>{copy.retry}</Button></>}
  </Popover>;
}

export function VideoTile({ name, stream, status, local, muted = local, testId }: {
  name: string;
  stream: MediaStream | null;
  status?: MediaState | null;
  local?: boolean;
  muted?: boolean;
  testId: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.srcObject = stream;
    if (stream) void element.play().catch(() => undefined);
    return () => { element.srcObject = null; };
  }, [stream]);

  return <div className={`session-video-tile ${local ? 'local' : ''}`} data-testid={testId}>
    <UserRound aria-hidden />
    <video ref={video} data-camera={status?.camera !== false && Boolean(stream)} autoPlay playsInline muted={muted} aria-label={name} />
    <span>{name}</span>
    {!stream && <small className="session-video-placeholder">{copy.loading}</small>}
    <div className="session-video-icons">
      {status?.mic === false && <MicOff size={16} aria-label={copy.muted} role="img" />}
      {status?.camera === false && <VideoOff size={16} aria-label={copy.off} role="img" />}
    </div>
  </div>;
}

export function ExpandPeerVideo({ name, roleLabel, peer }: { name: string; roleLabel: string; peer: SessionMedia['peer'] }) {
  const [open, setOpen] = useState(false);
  const title = `${roleLabel} video`;
  return <Dialog open={open} onOpenChange={setOpen} title={title} description="Expanded video"
    contentClassName="session-video-dialog"
    trigger={<IconButton label={`Expand ${title.toLowerCase()}`} className="session-video-expand"><Maximize2 aria-hidden /></IconButton>}>
    <VideoTile name={name} stream={peer.remoteStream} status={peer.remoteState} muted testId="expanded-video-tile" />
    <IconButton label="Return video to corner" className="session-video-return" onClick={() => setOpen(false)}>
      <Minimize2 aria-hidden />
    </IconButton>
  </Dialog>;
}

export function MediaDiagnostics({ peer }: { peer: SessionMedia['peer'] }) {
  if (!peer.debug) return null;
  return <aside className="session-media-debug" aria-label={copy.diagnostics}>
    <div>{peer.state}</div>
    <div>{copy.candidate} {peer.stats?.candidate ?? '—'}</div>
    <div>{copy.rtt} {peer.stats?.rttMs ?? '—'} ms</div>
    <div>{copy.bitrate} {peer.stats?.kbps ?? '—'} kbps</div>
  </aside>;
}
