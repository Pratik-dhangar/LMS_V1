import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { YoutubeObj } from '@live-session-studio/protocol';
import { AssetStatus, type MediaSyncProps } from './BoardMedia';
import { assetCopy as copy } from './assetStrings';

type Player = {
  destroy: () => void;
  getPlayerState: () => number;
  getCurrentTime: () => number;
  seekTo: (seconds: number, seekAhead: boolean) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  mute: () => void;
};
type PlayerEvent = { target: Player; data: number };
type PlayerAPI = { Player: new (element: HTMLIFrameElement, options: {
  events: { onReady: (event: PlayerEvent) => void; onError: () => void; onStateChange: (event: PlayerEvent) => void };
}) => Player };
type YouTubeWindow = Window & { YT?: PlayerAPI; onYouTubeIframeAPIReady?: () => void };
let pendingAPI: Promise<PlayerAPI> | undefined;

function loadApi(): Promise<PlayerAPI> {
  const target = window as YouTubeWindow;
  if (target.YT?.Player) return Promise.resolve(target.YT);
  if (pendingAPI) return pendingAPI;
  pendingAPI = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.youtube.com/iframe_api';
    const fail = () => { window.clearTimeout(timeout); script.remove(); pendingAPI = undefined; reject(new Error()); };
    const timeout = window.setTimeout(fail, 12000);
    script.onerror = fail;
    target.onYouTubeIframeAPIReady = () => {
      if (!target.YT?.Player) { fail(); return; }
      window.clearTimeout(timeout);
      resolve(target.YT);
    };
    document.head.appendChild(script);
  });
  return pendingAPI;
}

export function YoutubeTile({ object, store, send, trainer }: MediaSyncProps & { object: YoutubeObj }) {
  const parent = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const sync = useStore(store, (state) => state.ephemeralState[`media_state:${object.id}`]);

  useEffect(() => {
    if (!/^[a-zA-Z0-9_-]{11}$/.test(object.youtubeId) || !parent.current) { setStatus('error'); return; }
    let closed = false;
    const holder = parent.current;
    const iframe = document.createElement('iframe');
    iframe.title = copy.embedded;
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    const query = new URLSearchParams({ enablejsapi: '1', origin: window.location.origin, controls: trainer ? '1' : '0', playsinline: '1' });
    iframe.src = `https://www.youtube-nocookie.com/embed/${object.youtubeId}?${query}`;
    holder.appendChild(iframe);
    let last = '';
    const publish = (current: Player) => {
      if (!trainer || !send) return;
      const state = current.getPlayerState();
      if (state !== 0 && state !== 1 && state !== 2) return;
      const time = current.getCurrentTime();
      const key = `${state}:${Math.round(time * 10)}`;
      if (last === key) return;
      last = key;
      const data = { id: object.id, playing: state === 1, currentTime: time };
      store.getState().setEphemeral('media_state', data);
      send('trainer', 'ephemeral', { topic: 'media_state', data });
    };
    const readyTimeout = window.setTimeout(() => { if (!closed && !player.current) setStatus('error'); }, 18000);
    void loadApi().then((api) => {
      if (closed) return;
      new api.Player(iframe, { events: {
        onReady: ({ target }) => {
          if (closed) { target.destroy(); return; }
          if (!trainer) target.mute();
          player.current = target;
          window.clearTimeout(readyTimeout);
          setStatus('ready');
        },
        onError: () => { if (!closed) setStatus('error'); },
        onStateChange: ({ target }) => { if (!closed) publish(target); },
      } });
    }).catch(() => { if (!closed) setStatus('error'); });
    const timer = window.setInterval(() => { if (player.current) publish(player.current); }, 650);
    return () => {
      closed = true;
      window.clearTimeout(readyTimeout);
      window.clearInterval(timer);
      player.current?.destroy();
      player.current = null;
      iframe.remove();
    };
  }, [object.id, object.youtubeId, send, store, trainer]);

  useEffect(() => {
    const current = player.current;
    if (status !== 'ready' || trainer || !current || !sync) return;
    if (typeof sync.currentTime === 'number' && Math.abs(current.getCurrentTime() - sync.currentTime) > .5) current.seekTo(sync.currentTime, true);
    if (sync.playing === true && current.getPlayerState() !== 1) current.playVideo();
    else if (sync.playing === false && current.getPlayerState() === 1) current.pauseVideo();
  }, [status, sync, trainer]);

  return <AssetStatus status={status}><div ref={parent} className="board-youtube" /></AssetStatus>;
}
