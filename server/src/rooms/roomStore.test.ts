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
  assert.ok(joined.room);

  const req = store.requestTransfer('sock-sender', 'sock-recv', SAMPLE_META);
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
});

test('RoomStore blocks unauthorized signaling and cancels active transfer on leave', () => {
  const store = new RoomStore();
  const created = store.createRoom('sock-sender', 'Alex');
  assert.ok(created.room);

  store.joinRoom('sock-recv', created.room.roomId, 'Sam');
  store.joinRoom('sock-other', created.room.roomId, 'Chris');

  const req = store.requestTransfer('sock-sender', 'sock-recv', SAMPLE_META);
  assert.ok(req.transfer);

  // Third participant cannot signal on the transfer
  assert.equal(
    store.authorizeSignaling('sock-other', 'sock-recv', req.transfer.transferId),
    false,
  );
  assert.equal(
    store.authorizeSignaling('sock-sender', 'sock-recv', req.transfer.transferId),
    true,
  );

  // Receiver leaving cancels active transfer
  const left = store.leaveRoom('sock-recv');
  assert.equal(left.cancelledTransfer?.status, 'cancelled');
});
