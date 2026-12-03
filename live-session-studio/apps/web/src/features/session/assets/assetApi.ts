import { getApiBaseUrl } from '../api';

export type Asset = {
  id: string;
  kind: 'image' | 'pdf' | 'video';
  filename: string;
  mime: string;
  size: number;
  url: string;
  thumbnailUrl: string | null;
};

export const assetUrl = (pathname: string): string => new URL(pathname, getApiBaseUrl() || window.location.origin).href;

const libraryPath = (roomId: string) => `${getApiBaseUrl()}/api/v2/rooms/${encodeURIComponent(roomId)}/assets`;

export async function listAssets(roomId: string, token: string, signal: AbortSignal): Promise<Asset[]> {
  const response = await fetch(libraryPath(roomId), { headers: { Authorization: `Bearer ${token}` }, signal });
  if (!response.ok) throw new Error(String(response.status));
  const data = await response.json() as { assets: Asset[] };
  return data.assets;
}

export function uploadAsset(roomId: string, token: string, file: File, progress: (percent: number) => void): Promise<Asset> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', libraryPath(roomId));
    xhr.responseType = 'json';
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) progress(Math.round(event.loaded / event.total * 100)); };
    xhr.onload = () => {
      if (xhr.status === 201) resolve(xhr.response as Asset);
      else {
        const payload = xhr.response as { detail?: unknown } | null;
        reject(new Error(typeof payload?.detail === 'string' ? payload.detail : undefined));
      }
    };
    xhr.onerror = () => reject(new Error());
    xhr.ontimeout = () => reject(new Error());
    xhr.timeout = 300000;
    const body = new FormData();
    body.append('file', file);
    xhr.send(body);
  });
}
