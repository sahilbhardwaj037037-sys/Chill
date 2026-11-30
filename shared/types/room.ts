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

export interface RoomState {
  roomId: string;
  createdAt: number;
  participants: Participant[];
  messages: ChatMessage[];
}

export interface CreateRoomPayload {
  hostName: string;
}

export interface CreateRoomResult {
  ok: boolean;
  room?: RoomState;
  participantId?: string;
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
  errorCode?: 'ROOM_NOT_FOUND' | 'INVALID_NAME' | 'ROOM_FULL';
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

export interface ServerToClientEvents {
  'room:updated': (room: RoomState) => void;
  'room:closed': (reason: string) => void;
  'chat:message': (message: ChatMessage) => void;
  'participant:joined': (participant: Participant) => void;
  'participant:left': (participant: { id: string; name: string }) => void;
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
  'room:leave': (payload: { roomId: string }) => void;
  'chat:send': (
    payload: SendMessagePayload,
    callback?: (res: SendMessageResult) => void,
  ) => void;
}
