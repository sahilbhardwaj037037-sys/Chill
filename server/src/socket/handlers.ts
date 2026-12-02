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
      if (!result.room || !result.participantId || !result.reconnectToken) {
        callback({ ok: false, error: result.error ?? 'Could not create room.' });
        return;
      }

      socket.join(result.room.roomId);
      callback({
        ok: true,
        room: result.room,
        participantId: result.participantId,
        reconnectToken: result.reconnectToken,
      });
    });

    socket.on('room:join', (payload, callback) => {
      const result = store.joinRoom(
        socket.id,
        payload?.roomId ?? '',
        payload?.name ?? '',
      );

      if (!result.room || !result.participant || !result.reconnectToken) {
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
        reconnectToken: result.reconnectToken,
      });
    });

    socket.on('room:rejoin', (payload, callback) => {
      const result = store.rejoinRoom(
        socket.id,
        payload?.roomId ?? '',
        payload?.participantId ?? '',
        payload?.reconnectToken ?? '',
      );

      if (!result.ok || !result.room || !result.participantId) {
        callback({
          ok: false,
          serverNow: result.serverNow,
          errorCode: result.errorCode,
          error: result.error ?? 'Unable to restore room session.',
        });
        return;
      }

      if (result.previousSocketId) {
        const previousSocket = io.sockets.sockets.get(result.previousSocketId);
        if (previousSocket) {
          previousSocket.leave(result.room.roomId);
          previousSocket.disconnect(true);
        }
      }

      socket.join(result.room.roomId);
      io.to(result.room.roomId).emit('room:updated', result.room);
      callback({
        ok: true,
        room: result.room,
        participantId: result.participantId,
        reconnectToken: result.reconnectToken,
        serverNow: result.serverNow,
      });
    });

    socket.on('room:leave', () => {
      handleExplicitLeave(io, store, socket);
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

    // Stage 2A: Transfer negotiation & authorized WebRTC signaling
    socket.on('transfer:request', (payload, callback) => {
      const result = store.requestTransfer(
        socket.id,
        payload?.receiverId ?? '',
        payload?.metadata,
        (expiredTransfer) => {
          io.to(expiredTransfer.roomId).emit('transfer:updated', expiredTransfer);
        },
      );

      if (!result.transfer) {
        callback({ ok: false, error: result.error ?? 'Could not start transfer.' });
        return;
      }

      io.to(result.transfer.roomId).emit('transfer:updated', result.transfer);
      callback({ ok: true, transfer: result.transfer });
    });

    socket.on('transfer:respond', (payload, callback) => {
      const result = store.respondToTransfer(
        socket.id,
        payload?.transferId ?? '',
        Boolean(payload?.accepted),
        payload?.reason,
      );

      if (!result.transfer) {
        callback?.({ ok: false, error: result.error ?? 'Could not respond to transfer.' });
        return;
      }

      io.to(result.transfer.roomId).emit('transfer:updated', result.transfer);
      callback?.({ ok: true });
    });

    socket.on('transfer:cancel', (payload, callback) => {
      const result = store.cancelTransfer(
        socket.id,
        payload?.transferId ?? '',
        payload?.reason,
      );

      if (!result.transfer) {
        callback?.({ ok: false, error: result.error ?? 'Could not cancel transfer.' });
        return;
      }

      io.to(result.transfer.roomId).emit('transfer:updated', result.transfer);
      callback?.({ ok: true });
    });

    socket.on('transfer:progress', (payload) => {
      const result = store.updateTransferProgress(
        socket.id,
        payload?.transferId ?? '',
        payload?.status,
        payload?.bytesTransferred ?? 0,
        payload?.reason,
      );

      if (result.transfer) {
        io.to(result.transfer.roomId).emit('transfer:updated', result.transfer);
      }
    });

    socket.on('transfer:ack', (payload) => {
      const result = store.acknowledgeTransferBytes(
        socket.id,
        payload?.transferId ?? '',
        payload?.confirmedBytes ?? -1,
      );

      if (result.transfer) {
        io.to(result.transfer.roomId).emit('transfer:updated', result.transfer);
      }
    });

    socket.on('transfer:clear', (payload, callback) => {
      const result = store.clearTransfer(socket.id, payload?.transferId ?? '');
      if (!result.ok || !result.roomId) {
        callback?.({ ok: false, error: result.error ?? 'Could not clear transfer.' });
        return;
      }

      io.to(result.roomId).emit('transfer:updated', null);
      callback?.({ ok: true });
    });

    // Stage 2B: Synchronized playback coordination (metadata/timestamps only; zero video bytes)
    socket.on('playback:command', (payload, callback) => {
      const result = store.applyPlaybackCommand(socket.id, payload);
      if (!result.playback || !result.roomId) {
        callback?.({ ok: false, error: result.error ?? 'Playback command rejected.' });
        return;
      }

      io.to(result.roomId).emit('playback:state', {
        playback: result.playback,
        serverNow: result.serverNow,
      });
      callback?.({ ok: true, playback: result.playback });
    });

    socket.on('playback:ping', (callback) => {
      callback({ serverNow: Date.now() });
    });

    socket.on('playback:sync-request', (callback) => {
      const state = store.getPlaybackState(socket.id);
      callback?.(state);
    });

    socket.on('webrtc:offer', (payload) => {
      const auth = store.authorizeSignaling(
        socket.id,
        payload?.targetId,
        payload?.transferId,
      );
      if (!auth) return;

      io.to(auth.targetSocketId).emit('webrtc:offer', {
        transferId: payload.transferId,
        fromId: auth.fromParticipantId,
        sdp: payload.sdp,
      });
    });

    socket.on('webrtc:answer', (payload) => {
      const auth = store.authorizeSignaling(
        socket.id,
        payload?.targetId,
        payload?.transferId,
      );
      if (!auth) return;

      io.to(auth.targetSocketId).emit('webrtc:answer', {
        transferId: payload.transferId,
        fromId: auth.fromParticipantId,
        sdp: payload.sdp,
      });
    });

    socket.on('webrtc:ice-candidate', (payload) => {
      const auth = store.authorizeSignaling(
        socket.id,
        payload?.targetId,
        payload?.transferId,
      );
      if (!auth) return;

      io.to(auth.targetSocketId).emit('webrtc:ice-candidate', {
        transferId: payload.transferId,
        fromId: auth.fromParticipantId,
        candidate: payload.candidate,
      });
    });

    socket.on('disconnect', () => {
      const { roomId, cancelledTransfer } = store.markDisconnected(
        socket.id,
        ({ roomId: expiredRoomId, leftParticipant, updatedRoom, closed }) => {
          if (!closed && updatedRoom) {
            io.to(expiredRoomId).emit('participant:left', {
              id: leftParticipant.id,
              name: leftParticipant.name,
            });
            io.to(expiredRoomId).emit('room:updated', updatedRoom);
          }
        },
      );

      if (roomId && cancelledTransfer) {
        io.to(roomId).emit('transfer:updated', cancelledTransfer);
      }
    });
  });
}

function handleExplicitLeave(
  io: TypedServer,
  store: RoomStore,
  socket: TypedSocket,
): void {
  const { roomId, leftParticipant, updatedRoom, cancelledTransfer, closed } =
    store.leaveRoom(socket.id);
  if (!roomId) return;

  socket.leave(roomId);

  if (!closed && updatedRoom) {
    if (cancelledTransfer) {
      io.to(roomId).emit('transfer:updated', cancelledTransfer);
    }
    if (leftParticipant) {
      socket.to(roomId).emit('participant:left', {
        id: leftParticipant.id,
        name: leftParticipant.name,
      });
    }
    io.to(roomId).emit('room:updated', updatedRoom);
  }
}
