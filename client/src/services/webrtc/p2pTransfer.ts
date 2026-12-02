import type { TransferMetadata } from '../../../../shared/types/room';
import {
  checkOpfsSupport,
  checkStorageQuota,
  createOpfsMovieWriter,
  type OpfsMovieWriter,
} from '../storage/opfsStorage';
import { computeCrc32 } from './crc32';

/**
 * Stage 2A WebRTC Peer-to-Peer Chunked MP4 Transfer Engine.
 *
 * Connectivity note: Uses free public STUN servers only. Direct P2P works on
 * most home/office networks, but symmetric NATs or strict corporate firewalls
 * may require a TURN relay in a future deployment.
 */

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export const TRANSFER_CONFIG = {
  chunkSizeBytes: 64 * 1024, // 64 KiB
  readBlockBytes: 1024 * 1024, // 1 MiB File API read block
  highWaterMarkBytes: 4 * 1024 * 1024, // 4 MiB SCTP send buffer ceiling
  lowWaterMarkBytes: 1024 * 1024, // 1 MiB refill threshold
  ackBatchBytes: 1024 * 1024, // 1 MiB receiver acknowledgement batch
  disconnectGraceMs: 10_000, // 10s grace period for transient WebRTC disconnects
  iceConnectTimeoutMs: 20_000, // 20s timeout for initial ICE/DataChannel establishment
  progressEmitIntervalMs: 250,
} as const;

const CHUNK_HEADER_BYTES = 8;

type ControlMessage =
  | {
      type: 'manifest';
      transferId: string;
      metadata: TransferMetadata;
    }
  | {
      type: 'eof';
      transferId: string;
      totalBytes: number;
      fileCrc32: number;
    };

export interface TransferSignalingBridge {
  sendOffer: (sdp: RTCSessionDescriptionInit) => void;
  sendAnswer: (sdp: RTCSessionDescriptionInit) => void;
  sendIceCandidate: (candidate: RTCIceCandidateInit) => void;
}

export interface SenderSessionCallbacks {
  onStateChange: (state: 'connecting' | 'transferring' | 'verifying' | 'completed' | 'failed') => void;
  onQueuedProgress: (bytesQueued: number, totalBytes: number) => void;
  onError: (message: string) => void;
}

export interface ReceiverSessionCallbacks {
  onStateChange: (state: 'connecting' | 'transferring' | 'verifying' | 'completed' | 'failed') => void;
  onProgress: (bytesWritten: number, totalBytes: number) => void;
  onAcknowledgeBytes: (confirmedBytes: number) => void;
  onCompleted: (file: File) => void;
  onError: (message: string) => void;
}

export interface P2PTransferSession {
  handleOffer: (sdp: RTCSessionDescriptionInit) => Promise<void>;
  handleAnswer: (sdp: RTCSessionDescriptionInit) => Promise<void>;
  handleIceCandidate: (candidate: RTCIceCandidateInit) => Promise<void>;
  cancel: () => Promise<void>;
}

function createPeerConnection(
  signaling: TransferSignalingBridge,
  isLifecycleSettled: () => boolean,
  onConnectionFailed: (reason: string) => void,
  gracePeriodMs: number = TRANSFER_CONFIG.disconnectGraceMs,
  connectTimeoutMs: number = TRANSFER_CONFIG.iceConnectTimeoutMs,
): {
  pc: RTCPeerConnection;
  queueOrAddIce: (candidate: RTCIceCandidateInit) => Promise<void>;
  flushIceQueue: () => Promise<void>;
  markConnected: () => void;
  disposeTimers: () => void;
} {
  const pc = new RTCPeerConnection({ iceServers: DEFAULT_ICE_SERVERS });
  const pendingIce: RTCIceCandidateInit[] = [];
  let disconnectTimer: number | null = null;
  let connectTimer: number | null = null;
  let hasConnected = false;
  let disposed = false;

  const clearDisconnectTimer = () => {
    if (disconnectTimer !== null) {
      window.clearTimeout(disconnectTimer);
      disconnectTimer = null;
    }
  };

  const clearConnectTimer = () => {
    if (connectTimer !== null) {
      window.clearTimeout(connectTimer);
      connectTimer = null;
    }
  };

  const markConnected = () => {
    hasConnected = true;
    clearConnectTimer();
  };

  const disposeTimers = () => {
    disposed = true;
    clearConnectTimer();
    clearDisconnectTimer();
  };

  connectTimer = window.setTimeout(() => {
    connectTimer = null;
    if (disposed || hasConnected || isLifecycleSettled()) {
      return;
    }
    onConnectionFailed(
      'Unable to establish peer-to-peer connection within 20 seconds.',
    );
  }, connectTimeoutMs);

  pc.onicecandidate = (event) => {
    if (!disposed && event.candidate) {
      signaling.sendIceCandidate(event.candidate.toJSON());
    }
  };

  pc.onconnectionstatechange = () => {
    if (disposed || isLifecycleSettled()) {
      clearConnectTimer();
      clearDisconnectTimer();
      return;
    }

    if (pc.connectionState === 'connected') {
      markConnected();
      clearDisconnectTimer();
    } else if (pc.connectionState === 'disconnected') {
      if (disconnectTimer === null) {
        disconnectTimer = window.setTimeout(() => {
          disconnectTimer = null;
          if (!disposed && !isLifecycleSettled() && pc.connectionState === 'disconnected') {
            onConnectionFailed(
              'Peer connection remained disconnected past the grace period.',
            );
          }
        }, gracePeriodMs);
      }
    } else if (pc.connectionState === 'failed') {
      clearConnectTimer();
      clearDisconnectTimer();
      onConnectionFailed(
        'Peer-to-peer connection failed. A strict NAT or firewall may be blocking direct WebRTC.',
      );
    } else if (pc.connectionState === 'closed') {
      clearConnectTimer();
      clearDisconnectTimer();
      if (!isLifecycleSettled()) {
        onConnectionFailed('Peer connection closed unexpectedly.');
      }
    }
  };

  const flushIceQueue = async () => {
    while (pendingIce.length > 0 && pc.remoteDescription && !disposed) {
      const candidate = pendingIce.shift()!;
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale ICE candidates
      }
    }
  };

  const queueOrAddIce = async (candidate: RTCIceCandidateInit) => {
    if (disposed) return;
    if (!pc.remoteDescription) {
      pendingIce.push(candidate);
      return;
    }
    try {
      await pc.addIceCandidate(candidate);
    } catch {
      // Ignore stale ICE candidates
    }
  };

  return { pc, queueOrAddIce, flushIceQueue, markConnected, disposeTimers };
}

type SessionLifecycle =
  | 'connecting'
  | 'transferring'
  | 'verifying'
  | 'completed'
  | 'aborted'
  | 'failed';

export function createSenderTransferSession(
  transferId: string,
  file: File,
  metadata: TransferMetadata,
  signaling: TransferSignalingBridge,
  callbacks: SenderSessionCallbacks,
): P2PTransferSession {
  let lifecycle: SessionLifecycle = 'connecting';
  let dc: RTCDataChannel | null = null;

  const isSettled = () =>
    lifecycle === 'verifying' ||
    lifecycle === 'completed' ||
    lifecycle === 'aborted' ||
    lifecycle === 'failed';

  const failOnce = (msg: string) => {
    if (isSettled()) return;
    lifecycle = 'failed';
    callbacks.onStateChange('failed');
    callbacks.onError(msg);
    cleanup();
  };

  const { pc, queueOrAddIce, flushIceQueue, markConnected, disposeTimers } = createPeerConnection(
    signaling,
    isSettled,
    failOnce,
  );

  const cleanup = () => {
    disposeTimers();
    try {
      dc?.close();
    } catch {
      // Ignore
    }
    try {
      pc.close();
    } catch {
      // Ignore
    }
  };

  const waitForLowBuffer = (channel: RTCDataChannel): Promise<void> => {
    if (channel.bufferedAmount < TRANSFER_CONFIG.highWaterMarkBytes) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const onLow = () => {
        cleanupListeners();
        resolve();
      };
      const onClose = () => {
        cleanupListeners();
        reject(new Error('DataChannel closed during backpressure wait.'));
      };
      const cleanupListeners = () => {
        channel.removeEventListener('bufferedamountlow', onLow);
        channel.removeEventListener('close', onClose);
      };
      channel.addEventListener('bufferedamountlow', onLow);
      channel.addEventListener('close', onClose);
    });
  };

  const streamFile = async (channel: RTCDataChannel) => {
    lifecycle = 'transferring';
    callbacks.onStateChange('transferring');

    const manifest: ControlMessage = {
      type: 'manifest',
      transferId,
      metadata,
    };
    channel.send(JSON.stringify(manifest));

    let offset = 0;
    let chunkIndex = 0;
    let fileCrc32 = 0;
    let lastProgressAt = 0;
    const transferStartAt = performance.now();
    let backpressureWaitMs = 0;
    let fileReadMs = 0;
    let crcAndFrameMs = 0;

    while (offset < file.size) {
      if (lifecycle !== 'transferring' || channel.readyState !== 'open') {
        throw new Error('Transfer was interrupted.');
      }

      const blockEnd = Math.min(offset + TRANSFER_CONFIG.readBlockBytes, file.size);
      const readStart = performance.now();
      const blockBuffer = await file.slice(offset, blockEnd).arrayBuffer();
      fileReadMs += performance.now() - readStart;
      const blockBytes = new Uint8Array(blockBuffer);

      let blockOffset = 0;
      while (blockOffset < blockBytes.length) {
        if (lifecycle !== 'transferring' || channel.readyState !== 'open') {
          throw new Error('Transfer was interrupted.');
        }

        const bpStart = performance.now();
        await waitForLowBuffer(channel);
        backpressureWaitMs += performance.now() - bpStart;
        if (lifecycle !== 'transferring' || channel.readyState !== 'open') {
          throw new Error('Transfer was cancelled.');
        }

        const chunkLen = Math.min(
          metadata.chunkSizeBytes,
          blockBytes.length - blockOffset,
        );
        const payload = blockBytes.subarray(blockOffset, blockOffset + chunkLen);

        const crcStart = performance.now();
        const chunkCrc = computeCrc32(payload);
        fileCrc32 = computeCrc32(payload, fileCrc32);

        // Frame: [4B chunkIndex LE][4B chunkCrc32 LE][payload]
        const frame = new Uint8Array(CHUNK_HEADER_BYTES + payload.length);
        const view = new DataView(frame.buffer);
        view.setUint32(0, chunkIndex, true);
        view.setUint32(4, chunkCrc, true);
        frame.set(payload, CHUNK_HEADER_BYTES);
        crcAndFrameMs += performance.now() - crcStart;

        channel.send(frame.buffer);

        blockOffset += chunkLen;
        offset += chunkLen;
        chunkIndex += 1;

        const now = performance.now();
        if (
          now - lastProgressAt >= TRANSFER_CONFIG.progressEmitIntervalMs ||
          offset === file.size
        ) {
          lastProgressAt = now;
          callbacks.onQueuedProgress(offset, file.size);
        }
      }
    }

    const eof: ControlMessage = {
      type: 'eof',
      transferId,
      totalBytes: file.size,
      fileCrc32,
    };
    channel.send(JSON.stringify(eof));
    if (import.meta.env.DEV) {
      const totalDurationMs = performance.now() - transferStartAt;
      const mb = file.size / (1024 * 1024);
      const stats = {
        fileSizeMB: Number(mb.toFixed(2)),
        chunkSizeKiB: metadata.chunkSizeBytes / 1024,
        chunks: chunkIndex,
        totalDurationMs: Math.round(totalDurationMs),
        throughputMBps: Number((mb / (totalDurationMs / 1000)).toFixed(2)),
        backpressureWaitMs: Math.round(backpressureWaitMs),
        fileReadMs: Math.round(fileReadMs),
        crcAndFrameMs: Math.round(crcAndFrameMs),
      };
      console.info('[Chill P2P Sender Benchmark]', stats);
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.p2pSenderBenchmark = JSON.stringify(stats);
      }
    }
    lifecycle = 'verifying';
    callbacks.onStateChange('verifying');
  };

  // Create reliable, ordered DataChannel and initiate offer
  dc = pc.createDataChannel('chill-mp4-transfer', { ordered: true });
  dc.binaryType = 'arraybuffer';
  dc.bufferedAmountLowThreshold = TRANSFER_CONFIG.lowWaterMarkBytes;

  dc.onopen = () => {
    if (!dc || lifecycle !== 'connecting') return;
    markConnected();
    streamFile(dc).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'File streaming failed.';
      failOnce(msg);
    });
  };

  dc.onerror = () => {
    failOnce('WebRTC DataChannel error during transfer.');
  };

  dc.onclose = () => {
    if (!isSettled()) {
      failOnce('DataChannel closed before transfer completed.');
    }
  };

  // Kick off offer negotiation
  callbacks.onStateChange('connecting');
  pc.createOffer()
    .then((offer) => pc.setLocalDescription(offer).then(() => offer))
    .then((offer) => {
      if (!isSettled()) {
        signaling.sendOffer(offer);
      }
    })
    .catch(() => {
      failOnce('Failed to create WebRTC offer.');
    });

  return {
    async handleOffer() {
      // Sender does not handle offers
    },
    async handleAnswer(sdp) {
      if (isSettled()) return;
      await pc.setRemoteDescription(sdp);
      await flushIceQueue();
    },
    async handleIceCandidate(candidate) {
      if (isSettled()) return;
      await queueOrAddIce(candidate);
    },
    async cancel() {
      if (lifecycle === 'completed' || lifecycle === 'aborted' || lifecycle === 'failed') {
        disposeTimers();
        return;
      }
      lifecycle = 'aborted';
      cleanup();
    },
  };
}

export function createReceiverTransferSession(
  transferId: string,
  expectedMetadata: TransferMetadata,
  signaling: TransferSignalingBridge,
  callbacks: ReceiverSessionCallbacks,
): P2PTransferSession {
  let lifecycle: SessionLifecycle = 'connecting';
  let writer: OpfsMovieWriter | null = null;
  let writeQueue: Promise<void> = Promise.resolve();
  let expectedChunkIndex = 0;
  let receivedBytes = 0;
  let lastAckedBytes = 0;
  let runningFileCrc32 = 0;
  let manifestReceived = false;
  let lastProgressAt = 0;
  let rxStartAt = 0;
  let opfsWriteMs = 0;
  let rxCrcMs = 0;
  let ackCount = 0;

  // Settled for connection-drop purposes once verifying/finalizing or terminal
  const isSettledForConnection = () =>
    lifecycle === 'verifying' ||
    lifecycle === 'completed' ||
    lifecycle === 'aborted' ||
    lifecycle === 'failed';

  const cleanup = async (deleteIncomplete: boolean) => {
    disposeTimers();
    if (deleteIncomplete && writer) {
      await writer.abort();
      writer = null;
    }
    try {
      pc.close();
    } catch {
      // Ignore
    }
  };

  const failOnce = (msg: string) => {
    if (lifecycle === 'completed' || lifecycle === 'aborted' || lifecycle === 'failed') {
      return;
    }
    lifecycle = 'failed';
    callbacks.onStateChange('failed');
    callbacks.onError(msg);
    void cleanup(true);
  };

  const { pc, queueOrAddIce, flushIceQueue, markConnected, disposeTimers } = createPeerConnection(
    signaling,
    isSettledForConnection,
    failOnce,
  );

  callbacks.onStateChange('connecting');

  // Prepare OPFS writer immediately
  const writerReadyPromise = (async () => {
    const support = checkOpfsSupport();
    if (!support.supported) {
      throw new Error(support.reason ?? 'OPFS storage is not supported.');
    }
    const quota = await checkStorageQuota(expectedMetadata.fileSizeBytes);
    if (!quota.ok) {
      throw new Error(quota.reason ?? 'Insufficient browser storage space.');
    }
    writer = await createOpfsMovieWriter(transferId);
  })();

  writerReadyPromise.catch((err: unknown) => {
    failOnce(
      err instanceof Error ? err.message : 'Unable to initialize OPFS storage.',
    );
  });

  pc.ondatachannel = (event) => {
    markConnected();
    const channel = event.channel;
    channel.binaryType = 'arraybuffer';

    channel.onmessage = (msgEvent) => {
      if (isSettledForConnection()) return;

      if (typeof msgEvent.data === 'string') {
        let parsed: ControlMessage;
        try {
          parsed = JSON.parse(msgEvent.data) as ControlMessage;
        } catch {
          failOnce('Received invalid transfer control message.');
          return;
        }

        if (parsed.type === 'manifest') {
          if (
            parsed.transferId !== transferId ||
            parsed.metadata.fileSizeBytes !== expectedMetadata.fileSizeBytes ||
            parsed.metadata.totalChunks !== expectedMetadata.totalChunks
          ) {
            failOnce('Transfer manifest did not match approved metadata.');
            return;
          }
          manifestReceived = true;
          rxStartAt = performance.now();
          lifecycle = 'transferring';
          callbacks.onStateChange('transferring');
          return;
        }

        if (parsed.type === 'eof') {
          writeQueue = writeQueue.then(async () => {
            if (lifecycle !== 'transferring' && lifecycle !== 'connecting') return;

            if (
              receivedBytes !== expectedMetadata.fileSizeBytes ||
              expectedChunkIndex !== expectedMetadata.totalChunks ||
              runningFileCrc32 !== parsed.fileCrc32
            ) {
              throw new Error(
                'Integrity verification failed: received movie data is incomplete or corrupted.',
              );
            }

            if (!writer) {
              throw new Error('Storage writer unavailable.');
            }

            // Transition to 'verifying' BEFORE awaiting OPFS finalize() so late
            // DataChannel closures cannot abort or delete the verified file.
            lifecycle = 'verifying';
            if (receivedBytes > lastAckedBytes) {
              lastAckedBytes = receivedBytes;
              ackCount += 1;
              callbacks.onAcknowledgeBytes(receivedBytes);
            }
            callbacks.onStateChange('verifying');

            const finalizeStart = performance.now();
            const file = await writer.finalize();
            opfsWriteMs += performance.now() - finalizeStart;
            // If somehow cancelled/failed externally, guard against duplicate callbacks
            if (lifecycle !== 'verifying') return;

            if (import.meta.env.DEV && rxStartAt > 0) {
              const totalDurationMs = performance.now() - rxStartAt;
              const mb = file.size / (1024 * 1024);
              const stats = {
                fileSizeMB: Number(mb.toFixed(2)),
                chunks: expectedChunkIndex,
                totalDurationMs: Math.round(totalDurationMs),
                throughputMBps: Number((mb / (totalDurationMs / 1000)).toFixed(2)),
                opfsWriteMs: Math.round(opfsWriteMs),
                rxCrcMs: Math.round(rxCrcMs),
                ackCount,
              };
              console.info('[Chill P2P Receiver Benchmark]', stats);
              if (typeof document !== 'undefined') {
                document.documentElement.dataset.p2pReceiverBenchmark = JSON.stringify(stats);
              }
            }

            lifecycle = 'completed';
            disposeTimers();
            callbacks.onStateChange('completed');
            callbacks.onCompleted(file);
            try {
              pc.close();
            } catch {
              // Ignore
            }
          });

          writeQueue.catch((err: unknown) => {
            failOnce(
              err instanceof Error ? err.message : 'Failed to finalize movie file.',
            );
          });
        }
        return;
      }

      if (msgEvent.data instanceof ArrayBuffer) {
        const raw = new Uint8Array(msgEvent.data);
        writeQueue = writeQueue.then(async () => {
          if (isSettledForConnection()) return;
          await writerReadyPromise;
          if (isSettledForConnection()) return;

          if (!manifestReceived) {
            throw new Error('Received chunk before transfer manifest.');
          }
          if (raw.byteLength <= CHUNK_HEADER_BYTES) {
            throw new Error('Received malformed chunk frame.');
          }

          const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
          const chunkIndex = view.getUint32(0, true);
          const expectedCrc = view.getUint32(4, true);
          const payload = raw.subarray(CHUNK_HEADER_BYTES);

          if (chunkIndex !== expectedChunkIndex) {
            throw new Error(
              `Out-of-order chunk received (expected ${expectedChunkIndex}, got ${chunkIndex}).`,
            );
          }

          const crcStart = performance.now();
          const actualCrc = computeCrc32(payload);
          rxCrcMs += performance.now() - crcStart;
          if (actualCrc !== expectedCrc) {
            throw new Error(`Chunk ${chunkIndex} failed CRC32 integrity check.`);
          }

          if (receivedBytes + payload.byteLength > expectedMetadata.fileSizeBytes) {
            throw new Error('Received bytes exceeded expected file size.');
          }

          if (!writer) {
            throw new Error('OPFS writer is not initialized.');
          }

          const writeStart = performance.now();
          await writer.writeChunk(payload);
          opfsWriteMs += performance.now() - writeStart;

          expectedChunkIndex += 1;
          receivedBytes += payload.byteLength;
          const fileCrcStart = performance.now();
          runningFileCrc32 = computeCrc32(payload, runningFileCrc32);
          rxCrcMs += performance.now() - fileCrcStart;

          if (receivedBytes - lastAckedBytes >= TRANSFER_CONFIG.ackBatchBytes) {
            lastAckedBytes = receivedBytes;
            ackCount += 1;
            callbacks.onAcknowledgeBytes(receivedBytes);
          }

          const now = performance.now();
          if (
            now - lastProgressAt >= TRANSFER_CONFIG.progressEmitIntervalMs ||
            receivedBytes === expectedMetadata.fileSizeBytes
          ) {
            lastProgressAt = now;
            callbacks.onProgress(receivedBytes, expectedMetadata.fileSizeBytes);
          }
        });

        writeQueue.catch((err: unknown) => {
          failOnce(
            err instanceof Error
              ? err.message
              : 'Failed while writing movie chunk to browser storage.',
          );
        });
      }
    };

    channel.onclose = () => {
      // Ignore DataChannel close once EOF checks passed and OPFS is finalizing/completed
      if (!isSettledForConnection()) {
        failOnce('Sender closed connection before transfer finished.');
      }
    };
  };

  return {
    async handleOffer(sdp) {
      if (isSettledForConnection()) return;
      await pc.setRemoteDescription(sdp);
      await flushIceQueue();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      signaling.sendAnswer(answer);
    },
    async handleAnswer() {
      // Receiver does not handle answers
    },
    async handleIceCandidate(candidate) {
      if (isSettledForConnection()) return;
      await queueOrAddIce(candidate);
    },
    async cancel() {
      // Never delete a file that is already finalizing or completed
      if (
        lifecycle === 'verifying' ||
        lifecycle === 'completed' ||
        lifecycle === 'aborted' ||
        lifecycle === 'failed'
      ) {
        disposeTimers();
        return;
      }
      lifecycle = 'aborted';
      await cleanup(true);
    },
  };
}
