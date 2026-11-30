import type { Server, Socket } from 'socket.io';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../../../shared/types/room.js';
import type { RoomStore } from '../rooms/roomStore.js';

type TypedServer = Server<ClientToServerEvents, ServerToClientEvents>;
type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

export function registerSocketHandlers(io: TypedServer, store: RoomStore): void {
  io.on('connection', (socket: TypedSocket) => {
    socket.on('room:create', (payload, callback) => {
      const result = store.createRoom(socket.id, payload?.hostName ?? '');
      if (!result.room || !result.participantId) {
        callback({ ok: false, error: result.error ?? 'Could not create room.' });
        return;
      }

      socket.join(result.room.roomId);
      callback({
        ok: true,
        room: result.room,
        participantId: result.participantId,
      });
    });

    socket.on('room:join', (payload, callback) => {
      const result = store.joinRoom(
        socket.id,
        payload?.roomId ?? '',
        payload?.name ?? '',
      );

      if (!result.room || !result.participant) {
        callback({
          ok: false,
          errorCode: result.errorCode,
          error: result.error ?? 'Could not join room.',
        });
        return;
      }

      socket.join(result.room.roomId);
      socket.to(result.room.roomId).emit('participant:joined', result.participant);
      io.to(result.room.roomId).emit('room:updated', result.room);

      callback({
        ok: true,
        room: result.room,
        participantId: result.participant.id,
      });
    });

    socket.on('room:leave', () => {
      handleLeave(io, store, socket);
    });

    socket.on('chat:send', (payload, callback) => {
      const result = store.addMessage(
        socket.id,
        payload?.roomId ?? '',
        payload?.text ?? '',
      );

      if (!result.message) {
        callback?.({ ok: false, error: result.error ?? 'Failed to send message.' });
        return;
      }

      io.to(result.message.roomId).emit('chat:message', result.message);
      callback?.({ ok: true });
    });

    // Stage 2: WebRTC signaling (offer, answer, ice-candidate) and
    // host-authoritative playback sync events will be registered here.

    socket.on('disconnect', () => {
      handleLeave(io, store, socket);
    });
  });
}

function handleLeave(io: TypedServer, store: RoomStore, socket: TypedSocket): void {
  const { roomId, leftParticipant, updatedRoom, closed } = store.leaveRoom(socket.id);
  if (!roomId) return;

  socket.leave(roomId);

  if (!closed && updatedRoom) {
    if (leftParticipant) {
      socket.to(roomId).emit('participant:left', {
        id: leftParticipant.id,
        name: leftParticipant.name,
      });
    }
    io.to(roomId).emit('room:updated', updatedRoom);
  }
}
