export type ConnectionPhase =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'connection_lost';

export interface Participant {
  id: string;
  name: string;
  isHost: boolean;
  joinedAt: number;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  isHost: boolean;
  text: string;
  timestamp: number;
}

export interface RoomSummary {
  roomId: string;
  hostName: string;
  participantCount: number;
  createdAt: number;
}

export type TransferStatus =
  | 'requested'
  | 'accepted'
  | 'rejected'
  | 'transferring'
  | 'verifying'
  | 'completed'
  | 'cancelled'
  | 'failed';

export interface TransferMetadata {
  fileName: string;
  fileSizeBytes: number;
  mimeType: 'video/mp4';
  chunkSizeBytes: number;
  totalChunks: number;
}

export interface ActiveTransferSummary {
  transferId: string;
  roomId: string;
  senderId: string;
  senderName: string;
  receiverId: string;
  receiverName: string;
  metadata: TransferMetadata;
  status: TransferStatus;
  bytesTransferred: number;
  reason?: string;
  createdAt: number;
  updatedAt: number;
}

export type PlaybackAction = 'play' | 'pause' | 'seek' | 'ended';

export interface RoomPlaybackState {
  mediaId: string;
  mediaName: string;
  isPlaying: boolean;
  positionSeconds: number;
  updatedAt: number;
  actorId: string;
  actorName: string;
  seq: number;
}

export interface PlaybackCommandPayload {
  mediaId: string;
  mediaName: string;
  action: PlaybackAction;
  positionSeconds: number;
}

export interface PlaybackCommandResult {
  ok: boolean;
  playback?: RoomPlaybackState;
  error?: string;
}

export interface RoomState {
  roomId: string;
  createdAt: number;
  participants: Participant[];
  messages: ChatMessage[];
  activeTransfer: ActiveTransferSummary | null;
  playback: RoomPlaybackState | null;
}

export interface CreateRoomPayload {
  hostName: string;
}

export interface CreateRoomResult {
  ok: boolean;
  room?: RoomState;
  participantId?: string;
  reconnectToken?: string;
  error?: string;
}

export interface JoinRoomPayload {
  roomId: string;
  name: string;
}

export interface JoinRoomResult {
  ok: boolean;
  room?: RoomState;
  participantId?: string;
  reconnectToken?: string;
  errorCode?: 'ROOM_NOT_FOUND' | 'INVALID_NAME' | 'ROOM_FULL';
  error?: string;
}

export interface RejoinRoomPayload {
  roomId: string;
  participantId: string;
  reconnectToken: string;
}

export interface RejoinRoomResult {
  ok: boolean;
  room?: RoomState;
  participantId?: string;
  reconnectToken?: string;
  serverNow?: number;
  errorCode?: 'ROOM_NOT_FOUND' | 'SESSION_EXPIRED' | 'UNAUTHORIZED';
  error?: string;
}

export interface SendMessagePayload {
  roomId: string;
  text: string;
}

export interface SendMessageResult {
  ok: boolean;
  error?: string;
}

export interface TransferRequestPayload {
  receiverId: string;
  metadata: TransferMetadata;
}

export interface TransferRequestResult {
  ok: boolean;
  transfer?: ActiveTransferSummary;
  error?: string;
}

export interface TransferRespondPayload {
  transferId: string;
  accepted: boolean;
  reason?: string;
}

export interface TransferActionResult {
  ok: boolean;
  error?: string;
}

export interface TransferProgressPayload {
  transferId: string;
  status: Extract<TransferStatus, 'transferring' | 'verifying' | 'completed' | 'failed'>;
  bytesTransferred: number;
  reason?: string;
}

export interface TransferAckPayload {
  transferId: string;
  confirmedBytes: number;
}

export interface WebRTCSessionDescriptionPayload {
  transferId: string;
  targetId: string;
  sdp: {
    type: 'offer' | 'answer';
    sdp?: string;
  };
}

export interface WebRTCIceCandidatePayload {
  transferId: string;
  targetId: string;
  candidate: {
    candidate?: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
    usernameFragment?: string | null;
  };
}

export interface ServerToClientEvents {
  'room:updated': (room: RoomState) => void;
  'room:closed': (reason: string) => void;
  'chat:message': (message: ChatMessage) => void;
  'participant:joined': (participant: Participant) => void;
  'participant:left': (participant: { id: string; name: string }) => void;

  'transfer:updated': (transfer: ActiveTransferSummary | null) => void;
  'playback:state': (payload: {
    playback: RoomPlaybackState;
    serverNow: number;
  }) => void;
  'webrtc:offer': (payload: {
    transferId: string;
    fromId: string;
    sdp: WebRTCSessionDescriptionPayload['sdp'];
  }) => void;
  'webrtc:answer': (payload: {
    transferId: string;
    fromId: string;
    sdp: WebRTCSessionDescriptionPayload['sdp'];
  }) => void;
  'webrtc:ice-candidate': (payload: {
    transferId: string;
    fromId: string;
    candidate: WebRTCIceCandidatePayload['candidate'];
  }) => void;
}

export interface ClientToServerEvents {
  'room:create': (
    payload: CreateRoomPayload,
    callback: (res: CreateRoomResult) => void,
  ) => void;
  'room:join': (
    payload: JoinRoomPayload,
    callback: (res: JoinRoomResult) => void,
  ) => void;
  'room:rejoin': (
    payload: RejoinRoomPayload,
    callback: (res: RejoinRoomResult) => void,
  ) => void;
  'room:leave': (payload: { roomId: string }) => void;
  'chat:send': (
    payload: SendMessagePayload,
    callback?: (res: SendMessageResult) => void,
  ) => void;

  'transfer:request': (
    payload: TransferRequestPayload,
    callback: (res: TransferRequestResult) => void,
  ) => void;
  'transfer:respond': (
    payload: TransferRespondPayload,
    callback?: (res: TransferActionResult) => void,
  ) => void;
  'transfer:cancel': (
    payload: { transferId: string; reason?: string },
    callback?: (res: TransferActionResult) => void,
  ) => void;
  'transfer:progress': (payload: TransferProgressPayload) => void;
  'transfer:ack': (payload: TransferAckPayload) => void;
  'transfer:clear': (
    payload: { transferId: string },
    callback?: (res: TransferActionResult) => void,
  ) => void;

  'playback:command': (
    payload: PlaybackCommandPayload,
    callback?: (res: PlaybackCommandResult) => void,
  ) => void;
  'playback:ping': (callback: (res: { serverNow: number }) => void) => void;
  'playback:sync-request': (
    callback?: (res: { playback: RoomPlaybackState | null; serverNow: number }) => void,
  ) => void;

  'webrtc:offer': (payload: WebRTCSessionDescriptionPayload) => void;
  'webrtc:answer': (payload: WebRTCSessionDescriptionPayload) => void;
  'webrtc:ice-candidate': (payload: WebRTCIceCandidatePayload) => void;
}
