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
 * Stage 1 & Stage 2A In-Memory Room & Transfer Store.
 *
 * Limitation: Room and transfer signaling state is stored in process memory only.
 * Movie files are NEVER uploaded to or stored on this server; they travel directly
 * between peers over WebRTC DataChannels.
 */

interface InternalRoom {
  roomId: string;
  createdAt: number;
  participants: Map<string, Participant>;
  messages: ChatMessage[];
  activeTransfer: ActiveTransferSummary | null;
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

  private sanitizeFileName(raw: string): string {
    // Strip any path segments or control characters; never expose local paths
    const base = raw.split(/[\\/]/).pop() ?? 'movie.mp4';
    return base.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 180) || 'movie.mp4';
  }

  private toRoomState(room: InternalRoom): RoomState {
    return {
      roomId: room.roomId,
      createdAt: room.createdAt,
      participants: Array.from(room.participants.values()).sort(
        (a, b) => a.joinedAt - b.joinedAt,
      ),
      messages: [...room.messages],
      activeTransfer: room.activeTransfer ? { ...room.activeTransfer } : null,
      playback: room.playback ? { ...room.playback } : null,
    };
  }

  public getRoomIdForSocket(socketId: string): string | undefined {
    return this.socketToRoom.get(socketId);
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
      activeTransfer: null,
      playback: null,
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
    cancelledTransfer?: ActiveTransferSummary;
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

    if (leftParticipant?.isHost) {
      const nextHost = Array.from(room.participants.values()).sort(
        (a, b) => a.joinedAt - b.joinedAt,
      )[0];
      if (nextHost) {
        nextHost.isHost = true;
      }
    }

    let cancelledTransfer: ActiveTransferSummary | undefined;
    if (
      room.activeTransfer &&
      ACTIVE_STATUSES.has(room.activeTransfer.status) &&
      (room.activeTransfer.senderId === socketId ||
        room.activeTransfer.receiverId === socketId)
    ) {
      room.activeTransfer = {
        ...room.activeTransfer,
        status: 'cancelled',
        reason: `${leftParticipant?.name ?? 'A participant'} left the room.`,
        updatedAt: Date.now(),
      };
      cancelledTransfer = { ...room.activeTransfer };
    }

    return {
      roomId,
      leftParticipant,
      updatedRoom: this.toRoomState(room),
      cancelledTransfer,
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

  public requestTransfer(
    senderId: string,
    receiverId: string,
    rawMetadata: TransferMetadata,
  ): { transfer?: ActiveTransferSummary; error?: string } {
    const roomId = this.socketToRoom.get(senderId);
    if (!roomId) {
      return { error: 'You are not in an active room.' };
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      return { error: 'Room not found.' };
    }

    const sender = room.participants.get(senderId);
    const receiver = room.participants.get(receiverId);
    if (!sender || !receiver) {
      return { error: 'Selected receiver is not in this room.' };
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
      senderId: sender.id,
      senderName: sender.name,
      receiverId: receiver.id,
      receiverName: receiver.name,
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

    room.activeTransfer = transfer;
    return { transfer: { ...transfer } };
  }

  public respondToTransfer(
    receiverId: string,
    transferId: string,
    accepted: boolean,
    reason?: string,
  ): { transfer?: ActiveTransferSummary; error?: string } {
    const roomId = this.socketToRoom.get(receiverId);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room || !room.activeTransfer) {
      return { error: 'No active transfer request found.' };
    }

    const transfer = room.activeTransfer;
    if (transfer.transferId !== transferId) {
      return { error: 'Transfer ID mismatch.' };
    }
    if (transfer.receiverId !== receiverId) {
      return { error: 'Only the designated receiver can respond to this request.' };
    }
    if (transfer.status !== 'requested') {
      return { error: 'This transfer request is no longer pending.' };
    }

    transfer.status = accepted ? 'accepted' : 'rejected';
    transfer.reason = accepted ? undefined : reason?.trim().slice(0, 160) || 'Declined by receiver.';
    transfer.updatedAt = Date.now();

    return { transfer: { ...transfer } };
  }

  public cancelTransfer(
    actorId: string,
    transferId: string,
    reason?: string,
  ): { transfer?: ActiveTransferSummary; error?: string } {
    const roomId = this.socketToRoom.get(actorId);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room || !room.activeTransfer) {
      return { error: 'No active transfer found.' };
    }

    const transfer = room.activeTransfer;
    if (transfer.transferId !== transferId) {
      return { error: 'Transfer ID mismatch.' };
    }
    if (transfer.senderId !== actorId && transfer.receiverId !== actorId) {
      return { error: 'Only transfer participants can cancel this transfer.' };
    }
    if (!ACTIVE_STATUSES.has(transfer.status)) {
      return { error: 'Transfer is already finished.' };
    }

    const actor = room.participants.get(actorId);
    transfer.status = 'cancelled';
    transfer.reason =
      reason?.trim().slice(0, 160) ||
      `Cancelled by ${actor?.name ?? 'participant'}.`;
    transfer.updatedAt = Date.now();

    return { transfer: { ...transfer } };
  }

  public updateTransferProgress(
    actorId: string,
    transferId: string,
    status: 'transferring' | 'verifying' | 'completed' | 'failed',
    bytesTransferred: number,
    reason?: string,
  ): { transfer?: ActiveTransferSummary } {
    const roomId = this.socketToRoom.get(actorId);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room || !room.activeTransfer) return {};

    const transfer = room.activeTransfer;
    if (transfer.transferId !== transferId) return {};
    if (transfer.senderId !== actorId && transfer.receiverId !== actorId) return {};
    if (!ACTIVE_STATUSES.has(transfer.status)) return {};

    // Receiver is authoritative for completion/verification; either peer can report failure
    if ((status === 'completed' || status === 'verifying') && actorId !== transfer.receiverId) {
      return {};
    }

    transfer.status = status;
    if (status === 'completed') {
      transfer.bytesTransferred = transfer.metadata.fileSizeBytes;
    } else if (status === 'failed') {
      // Preserve last receiver-confirmed bytes unless actor provided a valid bounded count <= existing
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
    actorId: string,
    transferId: string,
    confirmedBytes: number,
  ): { transfer?: ActiveTransferSummary } {
    const roomId = this.socketToRoom.get(actorId);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room || !room.activeTransfer) return {};

    const transfer = room.activeTransfer;
    if (transfer.transferId !== transferId) return {};
    // Only the designated receiver can acknowledge bytes written to OPFS
    if (actorId !== transfer.receiverId) return {};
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
    actorId: string,
    transferId: string,
  ): { roomId?: string; ok: boolean; error?: string } {
    const roomId = this.socketToRoom.get(actorId);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room || !room.activeTransfer) {
      return { ok: false, error: 'No transfer to clear.' };
    }

    if (room.activeTransfer.transferId !== transferId) {
      return { ok: false, error: 'Transfer ID mismatch.' };
    }

    if (ACTIVE_STATUSES.has(room.activeTransfer.status)) {
      return { ok: false, error: 'Cancel the active transfer before clearing.' };
    }

    if (
      room.activeTransfer.senderId !== actorId &&
      room.activeTransfer.receiverId !== actorId
    ) {
      return { ok: false, error: 'Only transfer participants can clear this state.' };
    }

    room.activeTransfer = null;
    return { roomId, ok: true };
  }

  public authorizeSignaling(
    fromId: string,
    targetId: string,
    transferId: string,
  ): boolean {
    const roomId = this.socketToRoom.get(fromId);
    if (!roomId || this.socketToRoom.get(targetId) !== roomId) {
      return false;
    }

    const room = this.rooms.get(roomId);
    const transfer = room?.activeTransfer;
    if (!transfer || transfer.transferId !== transferId) {
      return false;
    }

    if (!ACTIVE_STATUSES.has(transfer.status)) {
      return false;
    }

    const validPair =
      (transfer.senderId === fromId && transfer.receiverId === targetId) ||
      (transfer.receiverId === fromId && transfer.senderId === targetId);

    return validPair;
  }

  public applyPlaybackCommand(
    actorId: string,
    payload: PlaybackCommandPayload,
  ): { roomId?: string; playback?: RoomPlaybackState; serverNow: number; error?: string } {
    const serverNow = Date.now();
    const roomId = this.socketToRoom.get(actorId);
    if (!roomId) {
      return { serverNow, error: 'You are not in an active room.' };
    }

    const room = this.rooms.get(roomId);
    const actor = room?.participants.get(actorId);
    if (!room || !actor) {
      return { serverNow, error: 'Unauthorized room participant.' };
    }

    const mediaId = typeof payload?.mediaId === 'string' ? payload.mediaId.trim().slice(0, 240) : '';
    const mediaName = this.sanitizeFileName(payload?.mediaName ?? '');
    const action = payload?.action;
    const positionSeconds = payload?.positionSeconds;

    if (!mediaId) {
      return { serverNow, error: 'Invalid media identifier.' };
    }
    if (action !== 'play' && action !== 'pause' && action !== 'seek') {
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

    const prev = room.playback;
    const nextIsPlaying =
      action === 'play'
        ? true
        : action === 'pause'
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
      actorId: actor.id,
      actorName: actor.name,
      seq: (prev?.seq ?? 0) + 1,
    };

    room.playback = playback;
    return { roomId, playback: { ...playback }, serverNow };
  }

  public getPlaybackState(actorId: string): {
    playback: RoomPlaybackState | null;
    serverNow: number;
  } {
    const serverNow = Date.now();
    const roomId = this.socketToRoom.get(actorId);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    return {
      playback: room?.playback ? { ...room.playback } : null,
      serverNow,
    };
  }

  public getActiveRoomCount(): number {
    return this.rooms.size;
  }
}
