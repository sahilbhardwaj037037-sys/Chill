import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomStore } from './roomStore.js';

const SAMPLE_META = {
  fileName: 'movie.mp4',
  fileSizeBytes: 1024 * 1024,
  mimeType: 'video/mp4' as const,
  chunkSizeBytes: 64 * 1024,
  totalChunks: 16,
};

test('RoomStore enforces receiver-only monotonic acks and never marks completed from ack', () => {
  const store = new RoomStore();
  const created = store.createRoom('sock-sender', 'Alex');
  assert.ok(created.room);

  const joined = store.joinRoom('sock-recv', created.room.roomId, 'Sam');
  assert.ok(joined.room && joined.participant);
  const recvId = joined.participant.id;

  const req = store.requestTransfer('sock-sender', recvId, SAMPLE_META);
  assert.ok(req.transfer);

  const resp = store.respondToTransfer('sock-recv', req.transfer.transferId, true);
  assert.equal(resp.transfer?.status, 'accepted');

  // Sender cannot acknowledge bytes
  const senderAck = store.acknowledgeTransferBytes(
    'sock-sender',
    req.transfer.transferId,
    512 * 1024,
  );
  assert.equal(senderAck.transfer, undefined);

  // Out-of-range ack is rejected
  const overAck = store.acknowledgeTransferBytes(
    'sock-recv',
    req.transfer.transferId,
    SAMPLE_META.fileSizeBytes + 1,
  );
  assert.equal(overAck.transfer, undefined);

  // Valid receiver ack updates bytesTransferred and transitions accepted -> transferring
  const validAck = store.acknowledgeTransferBytes(
    'sock-recv',
    req.transfer.transferId,
    512 * 1024,
  );
  assert.equal(validAck.transfer?.bytesTransferred, 512 * 1024);
  assert.equal(validAck.transfer?.status, 'transferring');

  // Duplicate or decreasing ack is rejected
  const dupAck = store.acknowledgeTransferBytes(
    'sock-recv',
    req.transfer.transferId,
    512 * 1024,
  );
  assert.equal(dupAck.transfer, undefined);

  const decAck = store.acknowledgeTransferBytes(
    'sock-recv',
    req.transfer.transferId,
    256 * 1024,
  );
  assert.equal(decAck.transfer, undefined);

  // Ack at full fileSizeBytes must NOT mark transfer completed
  const fullAck = store.acknowledgeTransferBytes(
    'sock-recv',
    req.transfer.transferId,
    SAMPLE_META.fileSizeBytes,
  );
  assert.equal(fullAck.transfer?.bytesTransferred, SAMPLE_META.fileSizeBytes);
  assert.notEqual(fullAck.transfer?.status, 'completed');

  // Only explicit completed status from receiver marks completed
  const done = store.updateTransferProgress(
    'sock-recv',
    req.transfer.transferId,
    'completed',
    SAMPLE_META.fileSizeBytes,
  );
  assert.equal(done.transfer?.status, 'completed');
  store.dispose();
});

test('RoomStore blocks unauthorized signaling and cancels active transfer on leave', () => {
  const store = new RoomStore();
  const created = store.createRoom('sock-sender', 'Alex');
  assert.ok(created.room);

  const recv = store.joinRoom('sock-recv', created.room.roomId, 'Sam');
  assert.ok(recv.participant);
  store.joinRoom('sock-other', created.room.roomId, 'Chris');

  const req = store.requestTransfer('sock-sender', recv.participant.id, SAMPLE_META);
  assert.ok(req.transfer);

  // Third participant cannot signal on the transfer
  assert.equal(
    store.authorizeSignaling('sock-other', recv.participant.id, req.transfer.transferId),
    null,
  );
  assert.ok(
    store.authorizeSignaling('sock-sender', recv.participant.id, req.transfer.transferId),
  );

  // Receiver leaving cancels active transfer
  const left = store.leaveRoom('sock-recv');
  assert.equal(left.cancelledTransfer?.status, 'cancelled');
  store.dispose();
});

test('RoomStore validates playback commands, increments seq, and supports late-join sync', () => {
  const store = new RoomStore();
  const created = store.createRoom('sock-a', 'Alex');
  assert.ok(created.room);
  store.joinRoom('sock-b', created.room.roomId, 'Sam');

  // Non-member cannot control playback
  const unauth = store.applyPlaybackCommand('sock-outsider', {
    mediaId: 'movie.mp4::1024',
    mediaName: 'movie.mp4',
    action: 'play',
    positionSeconds: 0,
  });
  assert.equal(unauth.playback, undefined);
  assert.ok(unauth.error);

  // Invalid position rejected
  const badPos = store.applyPlaybackCommand('sock-a', {
    mediaId: 'movie.mp4::1024',
    mediaName: 'movie.mp4',
    action: 'seek',
    positionSeconds: -5,
  });
  assert.equal(badPos.playback, undefined);

  // Play from Alex
  const p1 = store.applyPlaybackCommand('sock-a', {
    mediaId: 'movie.mp4::1024',
    mediaName: 'movie.mp4',
    action: 'play',
    positionSeconds: 12.5,
  });
  assert.equal(p1.playback?.isPlaying, true);
  assert.equal(p1.playback?.seq, 1);
  assert.equal(p1.playback?.positionSeconds, 12.5);

  // Seek from Sam preserves isPlaying = true for matching mediaId
  const p2 = store.applyPlaybackCommand('sock-b', {
    mediaId: 'movie.mp4::1024',
    mediaName: 'movie.mp4',
    action: 'seek',
    positionSeconds: 45,
  });
  assert.equal(p2.playback?.isPlaying, true);
  assert.equal(p2.playback?.seq, 2);
  assert.equal(p2.playback?.positionSeconds, 45);

  // Late joiner receives playback state in roomState and getPlaybackState
  const late = store.joinRoom('sock-c', created.room.roomId, 'Chris');
  assert.equal(late.room?.playback?.seq, 2);
  assert.equal(late.room?.playback?.positionSeconds, 45);
  assert.equal(store.getPlaybackState('sock-c').playback?.seq, 2);

  // Pause from Sam
  const p3 = store.applyPlaybackCommand('sock-b', {
    mediaId: 'movie.mp4::1024',
    mediaName: 'movie.mp4',
    action: 'pause',
    positionSeconds: 47.2,
  });
  assert.equal(p3.playback?.isPlaying, false);
  assert.equal(p3.playback?.seq, 3);
  store.dispose();
});

test('RoomStore supports token-verified host and participant rejoin across repeated disconnect cycles', () => {
  const store = new RoomStore({ disconnectGraceMs: 5_000 });
  const created = store.createRoom('host-sock-1', 'Alex');
  assert.ok(created.room && created.participantId && created.reconnectToken);
  const roomId = created.room.roomId;
  const hostId = created.participantId;
  const hostToken = created.reconnectToken;

  const joined = store.joinRoom('guest-sock-1', roomId, 'Sam');
  assert.ok(joined.room && joined.participant && joined.reconnectToken);
  const guestId = joined.participant.id;
  const guestToken = joined.reconnectToken;

  // Set playback state and start a transfer before disconnect
  store.applyPlaybackCommand('host-sock-1', {
    mediaId: 'movie.mp4::1024',
    mediaName: 'movie.mp4',
    action: 'play',
    positionSeconds: 18,
  });
  const req = store.requestTransfer('host-sock-1', guestId, SAMPLE_META);
  assert.ok(req.transfer);

  // Unauthorized identity reclamation must be rejected
  const badRejoin = store.rejoinRoom('attacker-sock', roomId, hostId, 'wrong-token');
  assert.equal(badRejoin.ok, false);
  assert.equal(badRejoin.errorCode, 'UNAUTHORIZED');

  // Guest disconnects temporarily -> active transfer is immediately cancelled
  const disc1 = store.markDisconnected('guest-sock-1', () => {});
  assert.equal(disc1.cancelledTransfer?.status, 'cancelled');

  // Guest reconnects on new socket -> preserves identity, restores playback & cancelled transfer
  const rejoin1 = store.rejoinRoom('guest-sock-2', roomId, guestId, guestToken);
  assert.equal(rejoin1.ok, true);
  assert.equal(rejoin1.room?.participants.length, 2);
  assert.equal(rejoin1.room?.playback?.positionSeconds, 18);
  assert.equal(rejoin1.room?.playback?.isPlaying, true);
  assert.equal(rejoin1.room?.activeTransfer?.status, 'cancelled');

  // Duplicate rejoin on already-connected socket is idempotent (no duplicate participants)
  const dupRejoin = store.rejoinRoom('guest-sock-2', roomId, guestId, guestToken);
  assert.equal(dupRejoin.ok, true);
  assert.equal(dupRejoin.room?.participants.length, 2);

  // Chat works after rejoin on the new socket
  const msgRes = store.addMessage('guest-sock-2', roomId, 'Back online!');
  assert.ok(msgRes.message);
  assert.equal(msgRes.message.senderId, guestId);

  // Host disconnects temporarily and reconnects -> preserves host status
  store.markDisconnected('host-sock-1', () => {});
  const hostRejoin = store.rejoinRoom('host-sock-2', roomId, hostId, hostToken);
  assert.equal(hostRejoin.ok, true);
  const hostEntry = hostRejoin.room?.participants.find((p) => p.id === hostId);
  assert.equal(hostEntry?.isHost, true);
  assert.equal(hostRejoin.room?.participants.length, 2);

  // Repeated disconnect/reconnect cycle for guest
  store.markDisconnected('guest-sock-2', () => {});
  const rejoin2 = store.rejoinRoom('guest-sock-3', roomId, guestId, guestToken);
  assert.equal(rejoin2.ok, true);
  assert.equal(rejoin2.room?.participants.length, 2);
  const msgRes2 = store.addMessage('guest-sock-3', roomId, 'Cycle 2 works!');
  assert.ok(msgRes2.message);

  // Non-existent room returns ROOM_NOT_FOUND
  const missingRoom = store.rejoinRoom('guest-sock-3', 'NOPE9999', guestId, guestToken);
  assert.equal(missingRoom.ok, false);
  assert.equal(missingRoom.errorCode, 'ROOM_NOT_FOUND');

  store.dispose();
});

test('RoomStore expires participant session after disconnect grace window elapses', async () => {
  const store = new RoomStore({ disconnectGraceMs: 40 });
  const created = store.createRoom('host-sock', 'Alex');
  assert.ok(created.room && created.participantId && created.reconnectToken);
  const roomId = created.room.roomId;
  const hostId = created.participantId;
  const hostToken = created.reconnectToken;

  let expiredCalled = false;
  store.markDisconnected('host-sock', (res) => {
    expiredCalled = true;
    assert.equal(res.closed, true);
  });

  await new Promise((r) => setTimeout(r, 70));
  assert.equal(expiredCalled, true);

  const lateRejoin = store.rejoinRoom('host-sock-2', roomId, hostId, hostToken);
  assert.equal(lateRejoin.ok, false);
  assert.equal(lateRejoin.errorCode, 'ROOM_NOT_FOUND');
  store.dispose();
});

test('RoomStore detaches superseded socket on live rejoin and ignores its later disconnect', () => {
  const store = new RoomStore({ disconnectGraceMs: 5_000 });
  const created = store.createRoom('host-sock-1', 'Alex');
  assert.ok(created.room && created.participantId && created.reconnectToken);
  const roomId = created.room.roomId;
  const hostId = created.participantId;
  const hostToken = created.reconnectToken;

  store.joinRoom('guest-sock-1', roomId, 'Sam');

  // Rejoin on a new socket while old socket was still bound
  const rejoin = store.rejoinRoom('host-sock-2', roomId, hostId, hostToken);
  assert.equal(rejoin.ok, true);
  assert.equal(rejoin.previousSocketId, 'host-sock-1');

  // Old socket can no longer chat or control playback
  const oldChat = store.addMessage('host-sock-1', roomId, 'stale');
  assert.equal(oldChat.message, undefined);

  // Old socket disconnecting later does NOT affect the newly bound host
  const disc = store.markDisconnected('host-sock-1', () => {
    assert.fail('Old socket disconnect must not trigger grace expiry');
  });
  assert.equal(disc.roomId, undefined);
  assert.equal(store.getSocketIdForParticipant(roomId, hostId), 'host-sock-2');

  // New socket can still chat and retains host status
  const newChat = store.addMessage('host-sock-2', roomId, 'active');
  assert.equal(newChat.message?.isHost, true);

  store.dispose();
});

test('RoomStore expires pending transfer requests after timeout and rejects late acceptance', async () => {
  const store = new RoomStore({ transferRequestTimeoutMs: 40 });
  const created = store.createRoom('host-sock', 'Alex');
  assert.ok(created.room);
  const roomId = created.room.roomId;

  const joined = store.joinRoom('guest-sock', roomId, 'Sam');
  assert.ok(joined.participant);

  let timedOutTransferStatus: string | undefined;
  let timedOutReason: string | undefined;
  const req = store.requestTransfer(
    'host-sock',
    joined.participant.id,
    {
      fileName: 'movie.mp4',
      fileSizeBytes: 1024 * 1024,
      mimeType: 'video/mp4',
      chunkSizeBytes: 64 * 1024,
      totalChunks: 16,
    },
    (expired) => {
      timedOutTransferStatus = expired.status;
      timedOutReason = expired.reason;
    },
  );
  assert.equal(req.error, undefined);
  assert.ok(req.transfer);

  await new Promise((resolve) => setTimeout(resolve, 75));

  assert.equal(timedOutTransferStatus, 'cancelled');
  assert.match(timedOutReason ?? '', /timed out/i);

  const lateAccept = store.respondToTransfer('guest-sock', req.transfer.transferId, true);
  assert.equal(lateAccept.transfer, undefined);
  assert.ok(lateAccept.error);

  store.dispose();
});

test('RoomStore cancels pending transfer timeout when responded to in time', async () => {
  const store = new RoomStore({ transferRequestTimeoutMs: 40 });
  const created = store.createRoom('host-sock', 'Alex');
  assert.ok(created.room);
  const roomId = created.room.roomId;

  const joined = store.joinRoom('guest-sock', roomId, 'Sam');
  assert.ok(joined.participant);

  let expiredCalled = false;
  const req = store.requestTransfer(
    'host-sock',
    joined.participant.id,
    {
      fileName: 'movie.mp4',
      fileSizeBytes: 1024 * 1024,
      mimeType: 'video/mp4',
      chunkSizeBytes: 64 * 1024,
      totalChunks: 16,
    },
    () => {
      expiredCalled = true;
    },
  );
  assert.ok(req.transfer);

  const accepted = store.respondToTransfer('guest-sock', req.transfer.transferId, true);
  assert.equal(accepted.error, undefined);
  assert.equal(accepted.transfer?.status, 'accepted');

  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(expiredCalled, false);

  store.dispose();
});

test('RoomStore handles ended playback command and allows subsequent replay', () => {
  const store = new RoomStore();
  const created = store.createRoom('host-sock', 'Alex');
  assert.ok(created.room);

  const playRes = store.applyPlaybackCommand('host-sock', {
    mediaId: 'movie.mp4:1024',
    mediaName: 'movie.mp4',
    action: 'play',
    positionSeconds: 0,
  });
  assert.equal(playRes.error, undefined);
  assert.equal(playRes.playback?.isPlaying, true);
  assert.equal(playRes.playback?.seq, 1);

  const endedRes = store.applyPlaybackCommand('host-sock', {
    mediaId: 'movie.mp4:1024',
    mediaName: 'movie.mp4',
    action: 'ended',
    positionSeconds: 120,
  });
  assert.equal(endedRes.error, undefined);
  assert.equal(endedRes.playback?.isPlaying, false);
  assert.equal(endedRes.playback?.positionSeconds, 120);
  assert.equal(endedRes.playback?.seq, 2);

  const replayRes = store.applyPlaybackCommand('host-sock', {
    mediaId: 'movie.mp4:1024',
    mediaName: 'movie.mp4',
    action: 'play',
    positionSeconds: 0,
  });
  assert.equal(replayRes.error, undefined);
  assert.equal(replayRes.playback?.isPlaying, true);
  assert.equal(replayRes.playback?.positionSeconds, 0);
  assert.equal(replayRes.playback?.seq, 3);

  store.dispose();
});

test('RoomStore clears pending transfer timer when cancelled by disconnect or leave', async () => {
  const store = new RoomStore({ transferRequestTimeoutMs: 40, disconnectGraceMs: 5_000 });
  const created = store.createRoom('host-sock', 'Alex');
  assert.ok(created.room);
  const roomId = created.room.roomId;

  const joined = store.joinRoom('guest-sock', roomId, 'Sam');
  assert.ok(joined.participant);

  let expiredCalls = 0;
  const req1 = store.requestTransfer(
    'host-sock',
    joined.participant.id,
    {
      fileName: 'movie.mp4',
      fileSizeBytes: 1024 * 1024,
      mimeType: 'video/mp4',
      chunkSizeBytes: 64 * 1024,
      totalChunks: 16,
    },
    () => {
      expiredCalls += 1;
    },
  );
  assert.ok(req1.transfer);

  const disc = store.markDisconnected('guest-sock', () => {});
  assert.equal(disc.cancelledTransfer?.status, 'cancelled');

  // Reconnect guest and test leaveRoom cancellation while host remains
  assert.ok(joined.reconnectToken);
  const rejoin = store.rejoinRoom('guest-sock-2', roomId, joined.participant.id, joined.reconnectToken);
  assert.equal(rejoin.ok, true);

  const req2 = store.requestTransfer(
    'host-sock',
    joined.participant.id,
    {
      fileName: 'movie2.mp4',
      fileSizeBytes: 1024 * 1024,
      mimeType: 'video/mp4',
      chunkSizeBytes: 64 * 1024,
      totalChunks: 16,
    },
    () => {
      expiredCalls += 1;
    },
  );
  assert.ok(req2.transfer);

  const left = store.leaveRoom('guest-sock-2');
  assert.equal(left.closed, false);
  assert.equal(left.cancelledTransfer?.status, 'cancelled');

  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(expiredCalls, 0);

  store.dispose();
});

test('RoomStore preserves completed transfer metadata on rejoin while cancelling in-progress transfers on disconnect', () => {
  const store = new RoomStore({ disconnectGraceMs: 5_000 });
  const created = store.createRoom('host-sock', 'Alex');
  assert.ok(created.room && created.participantId && created.reconnectToken);
  const roomId = created.room.roomId;

  const joined = store.joinRoom('guest-sock', roomId, 'Sam');
  assert.ok(joined.participant && joined.reconnectToken);

  const req = store.requestTransfer('host-sock', joined.participant.id, {
    fileName: 'movie.mp4',
    fileSizeBytes: 14 * 1024 * 1024,
    mimeType: 'video/mp4',
    chunkSizeBytes: 64 * 1024,
    totalChunks: 224,
  });
  assert.ok(req.transfer);
  const transferId = req.transfer.transferId;

  store.respondToTransfer('guest-sock', transferId, true);
  store.updateTransferProgress('guest-sock', transferId, 'completed', 14 * 1024 * 1024);

  // Guest disconnects and rejoins after completed transfer: activeTransfer stays completed
  const disc = store.markDisconnected('guest-sock', () => {});
  assert.equal(disc.cancelledTransfer, undefined);

  const rejoin = store.rejoinRoom(
    'guest-sock-2',
    roomId,
    joined.participant.id,
    joined.reconnectToken,
  );
  assert.equal(rejoin.ok, true);
  assert.equal(rejoin.room?.activeTransfer?.transferId, transferId);
  assert.equal(rejoin.room?.activeTransfer?.status, 'completed');

  store.dispose();
});
