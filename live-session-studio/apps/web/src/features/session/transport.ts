import type {
  MessageType,
  ProtocolMessage,
  Role,
} from '@live-session-studio/protocol';

export type TransportStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface TransportStatusEvent {
  status: TransportStatus;
  reason?: string;
  retryCount?: number;
}

export interface OutboundMessage {
  v: 1;
  type: MessageType;
  id?: string;
  seq?: number;
  ts: number;
  from?: Role;
  payload: Record<string, unknown>;
}

export interface Transport {
  send(msg: ProtocolMessage | OutboundMessage): void;
  onMessage(cb: (msg: ProtocolMessage) => void): () => void;
  onStatus(cb: (event: TransportStatusEvent) => void): () => void;
  connect(): Promise<void> | void;
  close(reason?: string): void;
}
