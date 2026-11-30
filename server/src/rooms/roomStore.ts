import crypto from 'node:crypto';
import type {
  ChatMessage,
  Participant,
  RoomState,
  RoomSummary,
} from '../../../shared/types/room.js';
import { config } from '../config.js';

/**
 * Stage 1 In-Memory Room Store.
 *
 * Limitation: Room state is stored in process memory only.
 * Rooms do not persist across server restarts and cannot be shared across
 * multiple backend instances without introducing a shared store in a future stage.
 */

interface InternalRoom {
  roomId: string;
  createdAt: number;
  participants: Map<string, Participant>;
  messages: ChatMessage[];
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class RoomStore {
  private rooms = new Map<string, InternalRoom>();
  private socketToRoom = new Map<string, string>();

  private generateRoomId(): string {
    let id = '';
    do {
      const bytes = crypto.randomBytes(8);
      id = Array.from(bytes, (b) => ROOM_ALPHABET[b % ROOM_ALPHABET.length]).join('');
    } while (this.rooms.has(id));
    return id;
  }

  public normalizeRoomId(raw: string): string {
    return raw.trim().toUpperCase();
  }

  public sanitizeName(raw: string): string {
    return raw.trim().slice(0, config.maxNameLength);
  }

  private toRoomState(room: InternalRoom): RoomState {
    return {
      roomId: room.roomId,
      createdAt: room.createdAt,
      participants: Array.from(room.participants.values()).sort(
        (a, b) => a.joinedAt - b.joinedAt,
      ),
      messages: [...room.messages],
    };
  }

  public getRoomSummary(rawRoomId: string): RoomSummary | null {
    const roomId = this.normalizeRoomId(rawRoomId);
    const room = this.rooms.get(roomId);
    if (!room) return null;

    const host = Array.from(room.participants.values()).find((p) => p.isHost);
    return {
      roomId: room.roomId,
      hostName: host?.name ?? 'Host',
      participantCount: room.participants.size,
      createdAt: room.createdAt,
    };
  }

  public createRoom(
    socketId: string,
    rawHostName: string,
  ): { room?: RoomState; participantId?: string; error?: string } {
    const hostName = this.sanitizeName(rawHostName);
    if (!hostName) {
      return { error: 'Please enter a display name.' };
    }

    // Leave any prior room this socket was in
    this.leaveRoom(socketId);

    const roomId = this.generateRoomId();
    const host: Participant = {
      id: socketId,
      name: hostName,
      isHost: true,
      joinedAt: Date.now(),
    };

    const room: InternalRoom = {
      roomId,
      createdAt: Date.now(),
      participants: new Map([[socketId, host]]),
      messages: [],
    };

    this.rooms.set(roomId, room);
    this.socketToRoom.set(socketId, roomId);

    return {
      room: this.toRoomState(room),
      participantId: socketId,
    };
  }

  public joinRoom(
    socketId: string,
    rawRoomId: string,
    rawName: string,
  ): {
    room?: RoomState;
    participant?: Participant;
    errorCode?: 'ROOM_NOT_FOUND' | 'INVALID_NAME' | 'ROOM_FULL';
    error?: string;
  } {
    const roomId = this.normalizeRoomId(rawRoomId);
    const name = this.sanitizeName(rawName);

    if (!name) {
      return {
        errorCode: 'INVALID_NAME',
        error: 'Please enter your display name.',
      };
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      return {
        errorCode: 'ROOM_NOT_FOUND',
        error: 'This room does not exist or has already ended.',
      };
    }

    // If this socket is already in this room, update name and return state
    const existing = room.participants.get(socketId);
    if (existing) {
      existing.name = name;
      return {
        room: this.toRoomState(room),
        participant: existing,
      };
    }

    if (room.participants.size >= config.maxParticipantsPerRoom) {
      return {
        errorCode: 'ROOM_FULL',
        error: `This room has reached the ${config.maxParticipantsPerRoom}-person limit.`,
      };
    }

    // Leave any other room before joining this one
    this.leaveRoom(socketId);

    const participant: Participant = {
      id: socketId,
      name,
      isHost: false,
      joinedAt: Date.now(),
    };

    room.participants.set(socketId, participant);
    this.socketToRoom.set(socketId, roomId);

    return {
      room: this.toRoomState(room),
      participant,
    };
  }

  public leaveRoom(socketId: string): {
    roomId?: string;
    leftParticipant?: Participant;
    updatedRoom?: RoomState;
    closed?: boolean;
  } {
    const roomId = this.socketToRoom.get(socketId);
    if (!roomId) return {};

    this.socketToRoom.delete(socketId);
    const room = this.rooms.get(roomId);
    if (!room) return {};

    const leftParticipant = room.participants.get(socketId);
    room.participants.delete(socketId);

    if (room.participants.size === 0) {
      this.rooms.delete(roomId);
      return { roomId, leftParticipant, closed: true };
    }

    // Promote the earliest remaining participant to host if the host left
    if (leftParticipant?.isHost) {
      const nextHost = Array.from(room.participants.values()).sort(
        (a, b) => a.joinedAt - b.joinedAt,
      )[0];
      if (nextHost) {
        nextHost.isHost = true;
      }
    }

    return {
      roomId,
      leftParticipant,
      updatedRoom: this.toRoomState(room),
      closed: false,
    };
  }

  public addMessage(
    socketId: string,
    rawRoomId: string,
    rawText: string,
  ): { message?: ChatMessage; error?: string } {
    const roomId = this.normalizeRoomId(rawRoomId);
    const room = this.rooms.get(roomId);
    if (!room) {
      return { error: 'Room not found.' };
    }

    const sender = room.participants.get(socketId);
    if (!sender) {
      return { error: 'You are not a member of this room.' };
    }

    const text = rawText.trim().slice(0, config.maxMessageLength);
    if (!text) {
      return { error: 'Message cannot be empty.' };
    }

    const message: ChatMessage = {
      id: crypto.randomUUID(),
      roomId,
      senderId: sender.id,
      senderName: sender.name,
      isHost: sender.isHost,
      text,
      timestamp: Date.now(),
    };

    room.messages.push(message);
    if (room.messages.length > config.maxChatHistory) {
      room.messages.shift();
    }

    return { message };
  }

  public getActiveRoomCount(): number {
    return this.rooms.size;
  }
}
