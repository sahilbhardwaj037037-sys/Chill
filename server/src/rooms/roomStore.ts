import crypto from 'node:crypto';
import type {
  ActiveTransferSummary,
  ChatMessage,
  Participant,
  PlaybackCommandPayload,
  RoomPlaybackState,
  RoomState,
  RoomSummary,
  TransferMetadata,
  TransferStatus,
} from '../../../shared/types/room.js';
import { config } from '../config.js';

/**
 * Stage 1, 2A, 2B & 2C In-Memory Room, Transfer, and Playback Store.
 *
 * Limitation: State is stored in process memory only.
 * Movie files are NEVER uploaded to or stored on this server.
 */

interface InternalParticipant {
  participant: Participant;
  reconnectToken: string;
  socketId: string | null;
  disconnectTimer?: ReturnType<typeof setTimeout>;
}

interface InternalRoom {
  roomId: string;
  createdAt: number;
  participants: Map<string, InternalParticipant>; // keyed by stable participantId
  messages: ChatMessage[];
  activeTransfer: ActiveTransferSummary | null;
  transferTimer?: ReturnType<typeof setTimeout>;
  playback: RoomPlaybackState | null;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ACTIVE_STATUSES = new Set<TransferStatus>([
  'requested',
  'accepted',
  'transferring',
  'verifying',
]);
const MIN_CHUNK_BYTES = 16 * 1024;
const MAX_CHUNK_BYTES = 256 * 1024;
const DEFAULT_DISCONNECT_GRACE_MS = 15_000;
const DEFAULT_TRANSFER_REQUEST_TIMEOUT_MS = 60_000;

export class RoomStore {
  private rooms = new Map<string, InternalRoom>();
  private socketToRoom = new Map<string, string>();
  private socketToParticipant = new Map<string, string>();
  private readonly disconnectGraceMs: number;
  private readonly transferRequestTimeoutMs: number;

  constructor(options?: {
    disconnectGraceMs?: number;
    transferRequestTimeoutMs?: number;
  }) {
    this.disconnectGraceMs = options?.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS;
    this.transferRequestTimeoutMs =
      options?.transferRequestTimeoutMs ?? DEFAULT_TRANSFER_REQUEST_TIMEOUT_MS;
  }

  private clearTransferTimer(room: InternalRoom): void {
    if (room.transferTimer) {
      clearTimeout(room.transferTimer);
      room.transferTimer = undefined;
    }
  }

  private generateRoomId(): string {
    let id = '';
    do {
      const bytes = crypto.randomBytes(8);
      id = Array.from(bytes, (b) => ROOM_ALPHABET[b % ROOM_ALPHABET.length]).join('');
    } while (this.rooms.has(id));
    return id;
  }

  private generateReconnectToken(): string {
    return crypto.randomBytes(24).toString('hex');
  }

  private tokensMatch(expected: string, provided: string): boolean {
    if (!expected || !provided || typeof provided !== 'string') return false;
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(provided, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  public normalizeRoomId(raw: string): string {
    return raw.trim().toUpperCase();
  }

  public sanitizeName(raw: string): string {
    return raw.trim().slice(0, config.maxNameLength);
  }

  private sanitizeFileName(raw: string): string {
    const base = raw.split(/[\\/]/).pop() ?? 'movie.mp4';
    return base.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 180) || 'movie.mp4';
  }

  private toRoomState(room: InternalRoom): RoomState {
    return {
      roomId: room.roomId,
      createdAt: room.createdAt,
      participants: Array.from(room.participants.values())
        .map((ip) => ip.participant)
        .sort((a, b) => a.joinedAt - b.joinedAt),
      messages: [...room.messages],
      activeTransfer: room.activeTransfer ? { ...room.activeTransfer } : null,
      playback: room.playback ? { ...room.playback } : null,
    };
  }

  private getParticipantContext(socketId: string): {
    roomId: string;
    room: InternalRoom;
    participantId: string;
    entry: InternalParticipant;
  } | null {
    const roomId = this.socketToRoom.get(socketId);
    const participantId = this.socketToParticipant.get(socketId);
    if (!roomId || !participantId) return null;

    const room = this.rooms.get(roomId);
    const entry = room?.participants.get(participantId);
    if (!room || !entry) return null;

    return { roomId, room, participantId, entry };
  }

  public getRoomIdForSocket(socketId: string): string | undefined {
    return this.socketToRoom.get(socketId);
  }

  public getSocketIdForParticipant(roomId: string, participantId: string): string | null {
    const room = this.rooms.get(roomId);
    return room?.participants.get(participantId)?.socketId ?? null;
  }

  public getRoomSummary(rawRoomId: string): RoomSummary | null {
    const roomId = this.normalizeRoomId(rawRoomId);
    const room = this.rooms.get(roomId);
    if (!room) return null;

    const host = Array.from(room.participants.values()).find(
      (ip) => ip.participant.isHost,
    );
    return {
      roomId: room.roomId,
      hostName: host?.participant.name ?? 'Host',
      participantCount: room.participants.size,
      createdAt: room.createdAt,
    };
  }

  public createRoom(
    socketId: string,
    rawHostName: string,
  ): {
    room?: RoomState;
    participantId?: string;
    reconnectToken?: string;
    error?: string;
  } {
    const hostName = this.sanitizeName(rawHostName);
    if (!hostName) {
      return { error: 'Please enter a display name.' };
    }

    this.leaveRoom(socketId);

    const roomId = this.generateRoomId();
    const participantId = crypto.randomUUID();
    const reconnectToken = this.generateReconnectToken();

    const host: Participant = {
      id: participantId,
      name: hostName,
      isHost: true,
      joinedAt: Date.now(),
    };

    const room: InternalRoom = {
      roomId,
      createdAt: Date.now(),
      participants: new Map([
        [
          participantId,
          {
            participant: host,
            reconnectToken,
            socketId,
          },
        ],
      ]),
      messages: [],
      activeTransfer: null,
      playback: null,
    };

    this.rooms.set(roomId, room);
    this.socketToRoom.set(socketId, roomId);
    this.socketToParticipant.set(socketId, participantId);

    return {
      room: this.toRoomState(room),
      participantId,
      reconnectToken,
    };
  }

  public joinRoom(
    socketId: string,
    rawRoomId: string,
    rawName: string,
  ): {
    room?: RoomState;
    participant?: Participant;
    reconnectToken?: string;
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

    const existingParticipantId = this.socketToParticipant.get(socketId);
    if (existingParticipantId && this.socketToRoom.get(socketId) === roomId) {
      const existingEntry = room.participants.get(existingParticipantId);
      if (existingEntry) {
        existingEntry.participant.name = name;
        return {
          room: this.toRoomState(room),
          participant: existingEntry.participant,
          reconnectToken: existingEntry.reconnectToken,
        };
      }
    }

    if (room.participants.size >= config.maxParticipantsPerRoom) {
      return {
        errorCode: 'ROOM_FULL',
        error: `This room has reached the ${config.maxParticipantsPerRoom}-person limit.`,
      };
    }

    this.leaveRoom(socketId);

    const participantId = crypto.randomUUID();
    const reconnectToken = this.generateReconnectToken();
    const participant: Participant = {
      id: participantId,
      name,
      isHost: false,
      joinedAt: Date.now(),
    };

    room.participants.set(participantId, {
      participant,
      reconnectToken,
      socketId,
    });
    this.socketToRoom.set(socketId, roomId);
    this.socketToParticipant.set(socketId, participantId);

    return {
      room: this.toRoomState(room),
      participant,
      reconnectToken,
    };
  }

  public rejoinRoom(
    socketId: string,
    rawRoomId: string,
    participantId: string,
    reconnectToken: string,
  ): {
    ok: boolean;
    room?: RoomState;
    participantId?: string;
    reconnectToken?: string;
    previousSocketId?: string;
    serverNow: number;
    errorCode?: 'ROOM_NOT_FOUND' | 'SESSION_EXPIRED' | 'UNAUTHORIZED';
    error?: string;
  } {
    const serverNow = Date.now();
    const roomId = this.normalizeRoomId(rawRoomId);
    const room = this.rooms.get(roomId);
    if (!room) {
      return {
        ok: false,
        serverNow,
        errorCode: 'ROOM_NOT_FOUND',
        error: 'This room no longer exists or has ended.',
      };
    }

    const entry = room.participants.get(participantId);
    if (!entry) {
      return {
        ok: false,
        serverNow,
        errorCode: 'SESSION_EXPIRED',
        error: 'Your room session expired. Please rejoin with your name.',
      };
    }

    if (!this.tokensMatch(entry.reconnectToken, reconnectToken)) {
      return {
        ok: false,
        serverNow,
        errorCode: 'UNAUTHORIZED',
        error: 'Invalid session credentials for this participant.',
      };
    }

    if (entry.disconnectTimer) {
      clearTimeout(entry.disconnectTimer);
      entry.disconnectTimer = undefined;
    }

    // If rebinding from a different socket ID, detach old socket mappings cleanly
    const previousSocketId =
      entry.socketId && entry.socketId !== socketId ? entry.socketId : undefined;
    if (previousSocketId) {
      this.socketToRoom.delete(previousSocketId);
      this.socketToParticipant.delete(previousSocketId);
    }

    // If this socket was previously in a different room, leave that room first
    const priorRoom = this.socketToRoom.get(socketId);
    if (priorRoom && priorRoom !== roomId) {
      this.leaveRoom(socketId);
    }

    entry.socketId = socketId;
    this.socketToRoom.set(socketId, roomId);
    this.socketToParticipant.set(socketId, participantId);

    return {
      ok: true,
      room: this.toRoomState(room),
      participantId: entry.participant.id,
      reconnectToken: entry.reconnectToken,
      previousSocketId,
      serverNow,
    };
  }

  public markDisconnected(
    socketId: string,
    onGraceExpired: (result: {
      roomId: string;
      leftParticipant: Participant;
      updatedRoom?: RoomState;
      closed: boolean;
    }) => void,
  ): {
    roomId?: string;
    cancelledTransfer?: ActiveTransferSummary;
  } {
    const ctx = this.getParticipantContext(socketId);
    if (!ctx) return {};

    const { roomId, room, participantId, entry } = ctx;
    this.socketToRoom.delete(socketId);
    this.socketToParticipant.delete(socketId);
    entry.socketId = null;

    // P2P DataChannel transfers are not resumable; cancel immediately on disconnect
    let cancelledTransfer: ActiveTransferSummary | undefined;
    if (
      room.activeTransfer &&
      ACTIVE_STATUSES.has(room.activeTransfer.status) &&
      (room.activeTransfer.senderId === participantId ||
        room.activeTransfer.receiverId === participantId)
    ) {
      this.clearTransferTimer(room);
      room.activeTransfer = {
        ...room.activeTransfer,
        status: 'cancelled',
        reason: `${entry.participant.name} disconnected.`,
        updatedAt: Date.now(),
      };
      cancelledTransfer = { ...room.activeTransfer };
    }

    if (entry.disconnectTimer) {
      clearTimeout(entry.disconnectTimer);
    }

    entry.disconnectTimer = setTimeout(() => {
      entry.disconnectTimer = undefined;
      // Only remove if they haven't reconnected onto a new socket
      if (entry.socketId !== null) return;
      const removal = this.removeParticipantFromRoom(roomId, participantId);
      if (removal.leftParticipant) {
        onGraceExpired({
          roomId,
          leftParticipant: removal.leftParticipant,
          updatedRoom: removal.updatedRoom,
          closed: removal.closed,
        });
      }
    }, this.disconnectGraceMs);

    return { roomId, cancelledTransfer };
  }

  private removeParticipantFromRoom(
    roomId: string,
    participantId: string,
  ): {
    leftParticipant?: Participant;
    updatedRoom?: RoomState;
    cancelledTransfer?: ActiveTransferSummary;
    closed: boolean;
  } {
    const room = this.rooms.get(roomId);
    if (!room) return { closed: true };

    const entry = room.participants.get(participantId);
    if (!entry) return { closed: false };

    if (entry.disconnectTimer) {
      clearTimeout(entry.disconnectTimer);
      entry.disconnectTimer = undefined;
    }

    if (entry.socketId) {
      this.socketToRoom.delete(entry.socketId);
      this.socketToParticipant.delete(entry.socketId);
    }

    const leftParticipant = entry.participant;
    room.participants.delete(participantId);

    if (room.participants.size === 0) {
      this.clearTransferTimer(room);
      this.rooms.delete(roomId);
      return { leftParticipant, closed: true };
    }

    if (leftParticipant.isHost) {
      const candidates = Array.from(room.participants.values()).sort(
        (a, b) => a.participant.joinedAt - b.participant.joinedAt,
      );
      // Prefer an actively connected participant for host promotion
      const nextHost = candidates.find((c) => c.socketId !== null) ?? candidates[0];
      if (nextHost) {
        nextHost.participant.isHost = true;
      }
    }

    let cancelledTransfer: ActiveTransferSummary | undefined;
    if (
      room.activeTransfer &&
      ACTIVE_STATUSES.has(room.activeTransfer.status) &&
      (room.activeTransfer.senderId === participantId ||
        room.activeTransfer.receiverId === participantId)
    ) {
      this.clearTransferTimer(room);
      room.activeTransfer = {
        ...room.activeTransfer,
        status: 'cancelled',
        reason: `${leftParticipant.name} left the room.`,
        updatedAt: Date.now(),
      };
      cancelledTransfer = { ...room.activeTransfer };
    }

    return {
      leftParticipant,
      updatedRoom: this.toRoomState(room),
      cancelledTransfer,
      closed: false,
    };
  }

  public leaveRoom(socketId: string): {
    roomId?: string;
    leftParticipant?: Participant;
    updatedRoom?: RoomState;
    cancelledTransfer?: ActiveTransferSummary;
    closed?: boolean;
  } {
    const roomId = this.socketToRoom.get(socketId);
    const participantId = this.socketToParticipant.get(socketId);
    if (!roomId || !participantId) return {};

    this.socketToRoom.delete(socketId);
    this.socketToParticipant.delete(socketId);

    const res = this.removeParticipantFromRoom(roomId, participantId);
    return { roomId, ...res };
  }

  public addMessage(
    socketId: string,
    rawRoomId: string,
    rawText: string,
  ): { message?: ChatMessage; error?: string } {
    const roomId = this.normalizeRoomId(rawRoomId);
    const ctx = this.getParticipantContext(socketId);
    if (!ctx || ctx.roomId !== roomId) {
      const room = this.rooms.get(roomId);
      return {
        error: room ? 'You are not a member of this room.' : 'Room not found.',
      };
    }

    const text = rawText.trim().slice(0, config.maxMessageLength);
    if (!text) {
      return { error: 'Message cannot be empty.' };
    }

    const message: ChatMessage = {
      id: crypto.randomUUID(),
      roomId,
      senderId: ctx.participantId,
      senderName: ctx.entry.participant.name,
      isHost: ctx.entry.participant.isHost,
      text,
      timestamp: Date.now(),
    };

    ctx.room.messages.push(message);
    if (ctx.room.messages.length > config.maxChatHistory) {
      ctx.room.messages.shift();
    }

    return { message };
  }

  public requestTransfer(
    senderSocketId: string,
    receiverId: string,
    rawMetadata: TransferMetadata,
    onRequestTimeout?: (expiredTransfer: ActiveTransferSummary) => void,
  ): { transfer?: ActiveTransferSummary; error?: string } {
    const ctx = this.getParticipantContext(senderSocketId);
    if (!ctx) {
      return { error: 'You are not in an active room.' };
    }

    const { roomId, room, participantId: senderId, entry: senderEntry } = ctx;
    const receiverEntry = room.participants.get(receiverId);
    if (!receiverEntry || receiverEntry.socketId === null) {
      return { error: 'Selected receiver is not currently connected to this room.' };
    }
    if (senderId === receiverId) {
      return { error: 'You cannot transfer a file to yourself.' };
    }

    if (room.activeTransfer && ACTIVE_STATUSES.has(room.activeTransfer.status)) {
      return { error: 'Another transfer is already active in this room.' };
    }

    const fileName = this.sanitizeFileName(rawMetadata?.fileName ?? '');
    if (!fileName.toLowerCase().endsWith('.mp4')) {
      return { error: 'Only .mp4 files are allowed.' };
    }
    if (rawMetadata?.mimeType !== 'video/mp4') {
      return { error: 'Only video/mp4 MIME type is supported.' };
    }
    if (
      !Number.isFinite(rawMetadata.fileSizeBytes) ||
      rawMetadata.fileSizeBytes <= 0
    ) {
      return { error: 'Invalid MP4 file size.' };
    }
    if (
      !Number.isFinite(rawMetadata.chunkSizeBytes) ||
      rawMetadata.chunkSizeBytes < MIN_CHUNK_BYTES ||
      rawMetadata.chunkSizeBytes > MAX_CHUNK_BYTES
    ) {
      return { error: 'Invalid chunk size configuration.' };
    }

    const expectedChunks = Math.ceil(
      rawMetadata.fileSizeBytes / rawMetadata.chunkSizeBytes,
    );
    if (rawMetadata.totalChunks !== expectedChunks) {
      return { error: 'Transfer metadata chunk count mismatch.' };
    }

    const now = Date.now();
    const transfer: ActiveTransferSummary = {
      transferId: crypto.randomUUID(),
      roomId,
      senderId,
      senderName: senderEntry.participant.name,
      receiverId,
      receiverName: receiverEntry.participant.name,
      metadata: {
        fileName,
        fileSizeBytes: rawMetadata.fileSizeBytes,
        mimeType: 'video/mp4',
        chunkSizeBytes: rawMetadata.chunkSizeBytes,
        totalChunks: expectedChunks,
      },
      status: 'requested',
      bytesTransferred: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.clearTransferTimer(room);
    room.activeTransfer = transfer;
    room.transferTimer = setTimeout(() => {
      room.transferTimer = undefined;
      if (
        room.activeTransfer &&
        room.activeTransfer.transferId === transfer.transferId &&
        room.activeTransfer.status === 'requested'
      ) {
        room.activeTransfer = {
          ...room.activeTransfer,
          status: 'cancelled',
          reason: 'Transfer request timed out (no response within 60 seconds).',
          updatedAt: Date.now(),
        };
        onRequestTimeout?.({ ...room.activeTransfer });
      }
    }, this.transferRequestTimeoutMs);

    return { transfer: { ...transfer } };
  }

  public respondToTransfer(
    receiverSocketId: string,
    transferId: string,
    accepted: boolean,
    reason?: string,
  ): { transfer?: ActiveTransferSummary; error?: string } {
    const ctx = this.getParticipantContext(receiverSocketId);
    if (!ctx || !ctx.room.activeTransfer) {
      return { error: 'No active transfer request found.' };
    }

    const transfer = ctx.room.activeTransfer;
    if (transfer.transferId !== transferId) {
      return { error: 'Transfer ID mismatch.' };
    }
    if (transfer.receiverId !== ctx.participantId) {
      return { error: 'Only the designated receiver can respond to this request.' };
    }
    if (transfer.status !== 'requested') {
      return { error: 'This transfer request is no longer pending.' };
    }

    this.clearTransferTimer(ctx.room);
    transfer.status = accepted ? 'accepted' : 'rejected';
    transfer.reason = accepted ? undefined : reason?.trim().slice(0, 160) || 'Declined by receiver.';
    transfer.updatedAt = Date.now();

    return { transfer: { ...transfer } };
  }

  public cancelTransfer(
    actorSocketId: string,
    transferId: string,
    reason?: string,
  ): { transfer?: ActiveTransferSummary; error?: string } {
    const ctx = this.getParticipantContext(actorSocketId);
    if (!ctx || !ctx.room.activeTransfer) {
      return { error: 'No active transfer found.' };
    }

    const transfer = ctx.room.activeTransfer;
    if (transfer.transferId !== transferId) {
      return { error: 'Transfer ID mismatch.' };
    }
    if (transfer.senderId !== ctx.participantId && transfer.receiverId !== ctx.participantId) {
      return { error: 'Only transfer participants can cancel this transfer.' };
    }
    if (!ACTIVE_STATUSES.has(transfer.status)) {
      return { error: 'Transfer is already finished.' };
    }

    this.clearTransferTimer(ctx.room);
    transfer.status = 'cancelled';
    transfer.reason =
      reason?.trim().slice(0, 160) ||
      `Cancelled by ${ctx.entry.participant.name}.`;
    transfer.updatedAt = Date.now();

    return { transfer: { ...transfer } };
  }

  public updateTransferProgress(
    actorSocketId: string,
    transferId: string,
    status: 'transferring' | 'verifying' | 'completed' | 'failed',
    bytesTransferred: number,
    reason?: string,
  ): { transfer?: ActiveTransferSummary } {
    const ctx = this.getParticipantContext(actorSocketId);
    if (!ctx || !ctx.room.activeTransfer) return {};

    const transfer = ctx.room.activeTransfer;
    if (transfer.transferId !== transferId) return {};
    if (transfer.senderId !== ctx.participantId && transfer.receiverId !== ctx.participantId) return {};
    if (!ACTIVE_STATUSES.has(transfer.status)) return {};

    if ((status === 'completed' || status === 'verifying') && ctx.participantId !== transfer.receiverId) {
      return {};
    }

    transfer.status = status;
    if (status === 'completed') {
      transfer.bytesTransferred = transfer.metadata.fileSizeBytes;
    } else if (status === 'failed') {
      if (
        Number.isFinite(bytesTransferred) &&
        bytesTransferred >= transfer.bytesTransferred &&
        bytesTransferred <= transfer.metadata.fileSizeBytes
      ) {
        transfer.bytesTransferred = Math.floor(bytesTransferred);
      }
    }
    if (reason) {
      transfer.reason = reason.trim().slice(0, 160);
    }
    transfer.updatedAt = Date.now();

    return { transfer: { ...transfer } };
  }

  public acknowledgeTransferBytes(
    actorSocketId: string,
    transferId: string,
    confirmedBytes: number,
  ): { transfer?: ActiveTransferSummary } {
    const ctx = this.getParticipantContext(actorSocketId);
    if (!ctx || !ctx.room.activeTransfer) return {};

    const transfer = ctx.room.activeTransfer;
    if (transfer.transferId !== transferId) return {};
    if (ctx.participantId !== transfer.receiverId) return {};
    if (!ACTIVE_STATUSES.has(transfer.status)) return {};

    if (
      !Number.isFinite(confirmedBytes) ||
      !Number.isInteger(confirmedBytes) ||
      confirmedBytes <= transfer.bytesTransferred ||
      confirmedBytes > transfer.metadata.fileSizeBytes
    ) {
      return {};
    }

    transfer.bytesTransferred = confirmedBytes;
    if (transfer.status === 'accepted') {
      transfer.status = 'transferring';
    }
    transfer.updatedAt = Date.now();

    return { transfer: { ...transfer } };
  }

  public clearTransfer(
    actorSocketId: string,
    transferId: string,
  ): { roomId?: string; ok: boolean; error?: string } {
    const ctx = this.getParticipantContext(actorSocketId);
    if (!ctx || !ctx.room.activeTransfer) {
      return { ok: false, error: 'No transfer to clear.' };
    }

    if (ctx.room.activeTransfer.transferId !== transferId) {
      return { ok: false, error: 'Transfer ID mismatch.' };
    }

    if (ACTIVE_STATUSES.has(ctx.room.activeTransfer.status)) {
      return { ok: false, error: 'Cancel the active transfer before clearing.' };
    }

    if (
      ctx.room.activeTransfer.senderId !== ctx.participantId &&
      ctx.room.activeTransfer.receiverId !== ctx.participantId
    ) {
      return { ok: false, error: 'Only transfer participants can clear this state.' };
    }

    this.clearTransferTimer(ctx.room);
    ctx.room.activeTransfer = null;
    return { roomId: ctx.roomId, ok: true };
  }

  public authorizeSignaling(
    fromSocketId: string,
    targetParticipantId: string,
    transferId: string,
  ): { fromParticipantId: string; targetSocketId: string } | null {
    const ctx = this.getParticipantContext(fromSocketId);
    if (!ctx) return null;

    const { room, participantId: fromId } = ctx;
    const transfer = room.activeTransfer;
    if (!transfer || transfer.transferId !== transferId) return null;
    if (!ACTIVE_STATUSES.has(transfer.status)) return null;

    const validPair =
      (transfer.senderId === fromId && transfer.receiverId === targetParticipantId) ||
      (transfer.receiverId === fromId && transfer.senderId === targetParticipantId);
    if (!validPair) return null;

    const targetSocketId = room.participants.get(targetParticipantId)?.socketId;
    if (!targetSocketId) return null;

    return { fromParticipantId: fromId, targetSocketId };
  }

  public applyPlaybackCommand(
    actorSocketId: string,
    payload: PlaybackCommandPayload,
  ): { roomId?: string; playback?: RoomPlaybackState; serverNow: number; error?: string } {
    const serverNow = Date.now();
    const ctx = this.getParticipantContext(actorSocketId);
    if (!ctx) {
      return { serverNow, error: 'You are not in an active room.' };
    }

    const mediaId = typeof payload?.mediaId === 'string' ? payload.mediaId.trim().slice(0, 240) : '';
    const mediaName = this.sanitizeFileName(payload?.mediaName ?? '');
    const action = payload?.action;
    const positionSeconds = payload?.positionSeconds;

    if (!mediaId) {
      return { serverNow, error: 'Invalid media identifier.' };
    }
    if (
      action !== 'play' &&
      action !== 'pause' &&
      action !== 'seek' &&
      action !== 'ended'
    ) {
      return { serverNow, error: 'Invalid playback action.' };
    }
    if (
      typeof positionSeconds !== 'number' ||
      !Number.isFinite(positionSeconds) ||
      positionSeconds < 0 ||
      positionSeconds > 86_400
    ) {
      return { serverNow, error: 'Invalid playback position.' };
    }

    const prev = ctx.room.playback;
    const nextIsPlaying =
      action === 'play'
        ? true
        : action === 'pause' || action === 'ended'
          ? false
          : prev && prev.mediaId === mediaId
            ? prev.isPlaying
            : false;

    const playback: RoomPlaybackState = {
      mediaId,
      mediaName,
      isPlaying: nextIsPlaying,
      positionSeconds,
      updatedAt: serverNow,
      actorId: ctx.participantId,
      actorName: ctx.entry.participant.name,
      seq: (prev?.seq ?? 0) + 1,
    };

    ctx.room.playback = playback;
    return { roomId: ctx.roomId, playback: { ...playback }, serverNow };
  }

  public getPlaybackState(actorSocketId: string): {
    playback: RoomPlaybackState | null;
    serverNow: number;
  } {
    const serverNow = Date.now();
    const ctx = this.getParticipantContext(actorSocketId);
    return {
      playback: ctx?.room.playback ? { ...ctx.room.playback } : null,
      serverNow,
    };
  }

  public dispose(): void {
    for (const room of this.rooms.values()) {
      this.clearTransferTimer(room);
      for (const entry of room.participants.values()) {
        if (entry.disconnectTimer) {
          clearTimeout(entry.disconnectTimer);
          entry.disconnectTimer = undefined;
        }
      }
    }
    this.rooms.clear();
    this.socketToRoom.clear();
    this.socketToParticipant.clear();
  }

  public getActiveRoomCount(): number {
    return this.rooms.size;
  }
}
