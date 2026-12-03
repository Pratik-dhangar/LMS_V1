import type { Role } from '@live-session-studio/protocol';

export function getApiBaseUrl(): string {
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const envUrl =
    metaEnv && typeof metaEnv['VITE_API_URL'] === 'string'
      ? (metaEnv['VITE_API_URL'] as string)
      : '';
  return envUrl.replace(/\/+$/, '');
}

export function getWsBaseUrl(): string {
  const apiBase = getApiBaseUrl();
  if (apiBase) {
    return apiBase.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  }
  if (typeof window !== 'undefined' && window.location) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}`;
  }
  return 'ws://127.0.0.1:8000';
}

export interface CreateRoomResponse {
  roomId: string;
  trainerToken: string;
  learnerJoinCode: string;
}

export interface JoinRoomResponse {
  learnerToken: string;
  state: string;
}

interface JoinByCodeResponse extends JoinRoomResponse {
  roomId: string;
}

export interface RejoinRoomResponse {
  learnerToken: string;
  state: string;
}

export interface WsTicketResponse {
  ticket: string;
  expiresIn: number;
}

export interface StoredRoomAuth {
  token: string;
  role: Role;
}

export function saveRoomAuth(roomId: string, auth: StoredRoomAuth): void {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.setItem(`lss_auth_${roomId}`, JSON.stringify(auth));
}

export const LAST_LEFT_ROOM_KEY = 'lss_last_left_room';

export function loadRoomAuth(roomId: string): StoredRoomAuth | null {
  if (typeof sessionStorage === 'undefined') return null;
  const raw = sessionStorage.getItem(`lss_auth_${roomId}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredRoomAuth>;
    if (
      typeof parsed.token === 'string' &&
      (parsed.role === 'trainer' || parsed.role === 'learner')
    ) {
      return { token: parsed.token, role: parsed.role };
    }
  } catch {
    return null;
  }
  return null;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const res = await fetchImpl(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(res.status, detail);
  }
  return (await res.json()) as T;
}

export async function createRoom(fetchImpl?: typeof fetch): Promise<CreateRoomResponse> {
  return requestJson<CreateRoomResponse>('/api/v2/rooms', { method: 'POST' }, fetchImpl);
}

export function getRoomInfo(roomId: string, token: string, signal?: AbortSignal) {
  return requestJson<{ createdAt: number; learnerName: string | null }>(
    `/api/v2/rooms/${encodeURIComponent(roomId)}`,
    { headers: { Authorization: `Bearer ${token}` }, signal },
  );
}

export async function joinRoom(
  roomId: string,
  joinCode: string,
  displayName = 'Learner',
  fetchImpl?: typeof fetch,
): Promise<JoinRoomResponse> {
  return requestJson<JoinRoomResponse>(
    `/api/v2/rooms/${encodeURIComponent(roomId)}/join`,
    {
      method: 'POST',
      body: JSON.stringify({ joinCode, displayName }),
    },
    fetchImpl,
  );
}

export async function joinRoomByCode(joinCode: string, displayName: string): Promise<JoinByCodeResponse> {
  return requestJson<JoinByCodeResponse>('/api/v2/rooms/join', {
    method: 'POST',
    body: JSON.stringify({ joinCode, displayName }),
  });
}

export async function rejoinRoom(
  roomId: string,
  token: string,
  fetchImpl?: typeof fetch,
): Promise<RejoinRoomResponse> {
  return requestJson<RejoinRoomResponse>(
    `/api/v2/rooms/${encodeURIComponent(roomId)}/rejoin`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    },
    fetchImpl,
  );
}

export async function admitLearner(
  roomId: string,
  trainerToken: string,
  fetchImpl?: typeof fetch,
): Promise<{ status: string; admissionState: string }> {
  return requestJson<{ status: string; admissionState: string }>(
    `/api/v2/rooms/${encodeURIComponent(roomId)}/admit`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${trainerToken}` },
    },
    fetchImpl,
  );
}

export async function rejectLearner(
  roomId: string,
  trainerToken: string,
  fetchImpl?: typeof fetch,
): Promise<{ status: string; admissionState: string }> {
  return requestJson<{ status: string; admissionState: string }>(
    `/api/v2/rooms/${encodeURIComponent(roomId)}/reject`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${trainerToken}` },
    },
    fetchImpl,
  );
}

export async function endRoom(
  roomId: string,
  trainerToken: string,
  fetchImpl?: typeof fetch,
): Promise<{ status: string }> {
  return requestJson<{ status: string }>(
    `/api/v2/rooms/${encodeURIComponent(roomId)}/end`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${trainerToken}` },
    },
    fetchImpl,
  );
}

export async function issueWsTicket(
  roomId: string,
  token: string,
  fetchImpl?: typeof fetch,
): Promise<WsTicketResponse> {
  return requestJson<WsTicketResponse>(
    `/api/v2/rooms/${encodeURIComponent(roomId)}/ws-ticket`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    },
    fetchImpl,
  );
}

export async function getIceServers(
  token: string,
  fetchImpl?: typeof fetch,
): Promise<RTCIceServer[]> {
  const { iceServers } = await requestJson<{ iceServers: RTCIceServer[] }>(
    '/api/v2/ice-servers',
    { headers: { Authorization: `Bearer ${token}` } },
    fetchImpl,
  );
  return iceServers;
}
