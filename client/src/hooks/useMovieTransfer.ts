import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveTransferSummary,
  TransferMetadata,
} from '../../../shared/types/room';
import { useSocket } from '../context/SocketContext';
import {
  checkOpfsSupport,
  deleteOpfsMovie,
  loadOpfsMovie,
} from '../services/storage/opfsStorage';
import {
  createReceiverTransferSession,
  createSenderTransferSession,
  TRANSFER_CONFIG,
  type P2PTransferSession,
} from '../services/webrtc/p2pTransfer';

const COMPLETED_OPFS_STORAGE_PREFIX = 'chill_completed_opfs:';

interface StoredOpfsRecord {
  transferId: string;
  fileName: string;
  fileSizeBytes: number;
}

function readStoredOpfsRecord(roomId: string): StoredOpfsRecord | null {
  try {
    const raw = sessionStorage.getItem(`${COMPLETED_OPFS_STORAGE_PREFIX}${roomId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredOpfsRecord>;
    if (
      typeof parsed.transferId === 'string' &&
      typeof parsed.fileName === 'string' &&
      typeof parsed.fileSizeBytes === 'number' &&
      parsed.fileSizeBytes > 0
    ) {
      return {
        transferId: parsed.transferId,
        fileName: parsed.fileName,
        fileSizeBytes: parsed.fileSizeBytes,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeStoredOpfsRecord(roomId: string, record: StoredOpfsRecord): void {
  try {
    sessionStorage.setItem(
      `${COMPLETED_OPFS_STORAGE_PREFIX}${roomId}`,
      JSON.stringify(record),
    );
  } catch {
    // Ignore storage errors
  }
}

function clearStoredOpfsRecord(roomId: string): void {
  try {
    sessionStorage.removeItem(`${COMPLETED_OPFS_STORAGE_PREFIX}${roomId}`);
  } catch {
    // Ignore storage errors
  }
}

export interface SelectedMovie {
  file: File;
  objectUrl: string;
  name: string;
  sizeBytes: number;
  source: 'local' | 'received_opfs';
  transferId?: string;
}

export interface TransferMetrics {
  bytesPerSecond: number;
  etaSeconds: number | null;
}

export function useMovieTransfer(
  selectedMovie: SelectedMovie | null,
  onMovieReady: (movie: SelectedMovie | null) => void,
) {
  const {
    room,
    participantId,
    requestTransfer,
    respondToTransfer,
    cancelTransfer,
    reportTransferProgress,
    acknowledgeTransferBytes,
    clearTransfer,
    sendOffer,
    sendAnswer,
    sendIceCandidate,
    registerSignalingCallbacks,
  } = useSocket();

  const activeTransfer = room?.activeTransfer ?? null;
  const sessionRef = useRef<P2PTransferSession | null>(null);
  const activeSessionTransferIdRef = useRef<string | null>(null);
  const selectedFileRef = useRef<File | null>(null);
  const pendingOfferRef = useRef<{
    transferId: string;
    sdp: RTCSessionDescriptionInit;
  } | null>(null);
  const startTimeRef = useRef<number | null>(null);
  const currentBytesRef = useRef<number>(0);
  const attemptedRestoreRef = useRef<string | null>(null);

  const [senderQueuedBytes, setSenderQueuedBytes] = useState(0);
  const [receiverWrittenBytes, setReceiverWrittenBytes] = useState(0);
  const [metrics, setMetrics] = useState<TransferMetrics>({
    bytesPerSecond: 0,
    etaSeconds: null,
  });
  const [localError, setLocalError] = useState<string | null>(null);

  selectedFileRef.current =
    selectedMovie?.source === 'local' ? selectedMovie.file : null;

  const opfsCapability = checkOpfsSupport();

  const resetMetrics = useCallback(() => {
    startTimeRef.current = null;
    currentBytesRef.current = 0;
    setSenderQueuedBytes(0);
    setReceiverWrittenBytes(0);
    setMetrics({ bytesPerSecond: 0, etaSeconds: null });
  }, []);

  const updateMetrics = useCallback((confirmedBytes: number, totalBytes: number) => {
    currentBytesRef.current = confirmedBytes;
    if (!startTimeRef.current) {
      if (confirmedBytes > 0) {
        startTimeRef.current = performance.now();
      }
      return;
    }
    const elapsedSec = (performance.now() - startTimeRef.current) / 1000;
    if (elapsedSec > 0.2 && confirmedBytes > 0) {
      const bps = confirmedBytes / elapsedSec;
      const remaining = Math.max(0, totalBytes - confirmedBytes);
      setMetrics({
        bytesPerSecond: bps,
        etaSeconds: bps > 0 ? Math.ceil(remaining / bps) : null,
      });
    }
  }, []);

  // Update sender speed/ETA from receiver-confirmed bytes
  useEffect(() => {
    if (!activeTransfer || !participantId) return;
    if (activeTransfer.senderId === participantId) {
      updateMetrics(
        activeTransfer.bytesTransferred,
        activeTransfer.metadata.fileSizeBytes,
      );
    }
  }, [
    activeTransfer?.bytesTransferred,
    activeTransfer?.metadata.fileSizeBytes,
    activeTransfer?.senderId,
    activeTransfer,
    participantId,
    updateMetrics,
  ]);

  // Register WebRTC signaling listeners
  useEffect(() => {
    registerSignalingCallbacks({
      onOffer: ({ transferId, sdp }) => {
        if (
          sessionRef.current &&
          activeSessionTransferIdRef.current === transferId
        ) {
          void sessionRef.current.handleOffer(sdp);
        } else {
          pendingOfferRef.current = { transferId, sdp };
        }
      },
      onAnswer: ({ transferId, sdp }) => {
        if (
          sessionRef.current &&
          activeSessionTransferIdRef.current === transferId
        ) {
          void sessionRef.current.handleAnswer(sdp);
        }
      },
      onIceCandidate: ({ transferId, candidate }) => {
        if (
          sessionRef.current &&
          activeSessionTransferIdRef.current === transferId
        ) {
          void sessionRef.current.handleIceCandidate(candidate);
        }
      },
    });

    return () => registerSignalingCallbacks(null);
  }, [registerSignalingCallbacks]);

  // Manage P2P session lifecycle when transferId/status/participants change (NOT on progress ticks)
  const activeTransferId = activeTransfer?.transferId ?? null;
  const activeTransferStatus = activeTransfer?.status ?? null;
  const activeSenderId = activeTransfer?.senderId ?? null;
  const activeReceiverId = activeTransfer?.receiverId ?? null;
  const activeMetadata = activeTransfer?.metadata ?? null;

  useEffect(() => {
    if (!activeTransferId || !activeTransferStatus || !participantId || !activeMetadata) {
      if (sessionRef.current) {
        void sessionRef.current.cancel();
        sessionRef.current = null;
        activeSessionTransferIdRef.current = null;
      }
      resetMetrics();
      return;
    }

    const isSender = activeSenderId === participantId;
    const isReceiver = activeReceiverId === participantId;

    // Clean up on terminal states
    if (
      activeTransferStatus === 'cancelled' ||
      activeTransferStatus === 'rejected' ||
      activeTransferStatus === 'failed' ||
      activeTransferStatus === 'completed'
    ) {
      if (sessionRef.current) {
        if (activeTransferStatus !== 'completed') {
          void sessionRef.current.cancel();
        }
        sessionRef.current = null;
        activeSessionTransferIdRef.current = null;
      }
      return;
    }

    // Start WebRTC session once accepted
    if (
      activeTransferStatus === 'accepted' &&
      activeSessionTransferIdRef.current !== activeTransferId
    ) {
      const targetTransferId = activeTransferId;

      if (isSender && activeReceiverId) {
        const file = selectedFileRef.current;
        if (!file) {
          setLocalError('Selected MP4 file is no longer available.');
          reportTransferProgress({
            transferId: targetTransferId,
            status: 'failed',
            bytesTransferred: 0,
            reason: 'Sender file is no longer available.',
          });
          return;
        }

        setLocalError(null);
        resetMetrics();
        activeSessionTransferIdRef.current = targetTransferId;

        sessionRef.current = createSenderTransferSession(
          targetTransferId,
          file,
          activeMetadata,
          {
            sendOffer: (sdp) => sendOffer(targetTransferId, activeReceiverId, sdp),
            sendAnswer: (sdp) => sendAnswer(targetTransferId, activeReceiverId, sdp),
            sendIceCandidate: (c) =>
              sendIceCandidate(targetTransferId, activeReceiverId, c),
          },
          {
            onStateChange: (state) => {
              if (activeSessionTransferIdRef.current !== targetTransferId) return;
              if (state === 'transferring') {
                startTimeRef.current = performance.now();
                reportTransferProgress({
                  transferId: targetTransferId,
                  status: 'transferring',
                  bytesTransferred: currentBytesRef.current,
                });
              }
            },
            onQueuedProgress: (bytesQueued) => {
              if (activeSessionTransferIdRef.current !== targetTransferId) return;
              // Track sender buffer queueing locally only; never report as completed progress
              setSenderQueuedBytes(bytesQueued);
            },
            onError: (msg) => {
              if (activeSessionTransferIdRef.current !== targetTransferId) return;
              setLocalError(msg);
              reportTransferProgress({
                transferId: targetTransferId,
                status: 'failed',
                bytesTransferred: currentBytesRef.current,
                reason: msg,
              });
            },
          },
        );
      } else if (isReceiver && activeSenderId) {
        setLocalError(null);
        resetMetrics();
        activeSessionTransferIdRef.current = targetTransferId;

        const session = createReceiverTransferSession(
          targetTransferId,
          activeMetadata,
          {
            sendOffer: (sdp) => sendOffer(targetTransferId, activeSenderId, sdp),
            sendAnswer: (sdp) => sendAnswer(targetTransferId, activeSenderId, sdp),
            sendIceCandidate: (c) =>
              sendIceCandidate(targetTransferId, activeSenderId, c),
          },
          {
            onStateChange: (state) => {
              if (activeSessionTransferIdRef.current !== targetTransferId) return;
              if (state === 'transferring') {
                startTimeRef.current = performance.now();
              } else if (state === 'verifying') {
                reportTransferProgress({
                  transferId: targetTransferId,
                  status: 'verifying',
                  bytesTransferred: currentBytesRef.current,
                });
              }
            },
            onProgress: (bytesWritten, totalBytes) => {
              if (activeSessionTransferIdRef.current !== targetTransferId) return;
              setReceiverWrittenBytes(bytesWritten);
              updateMetrics(bytesWritten, totalBytes);
            },
            onAcknowledgeBytes: (confirmedBytes) => {
              if (activeSessionTransferIdRef.current !== targetTransferId) return;
              currentBytesRef.current = confirmedBytes;
              acknowledgeTransferBytes(targetTransferId, confirmedBytes);
            },
            onCompleted: (receivedFile) => {
              if (activeSessionTransferIdRef.current !== targetTransferId) return;
              currentBytesRef.current = receivedFile.size;
              setReceiverWrittenBytes(receivedFile.size);
              reportTransferProgress({
                transferId: targetTransferId,
                status: 'completed',
                bytesTransferred: receivedFile.size,
              });

              if (room?.roomId) {
                writeStoredOpfsRecord(room.roomId, {
                  transferId: targetTransferId,
                  fileName: activeMetadata.fileName,
                  fileSizeBytes: receivedFile.size,
                });
              }

              const objectUrl = URL.createObjectURL(receivedFile);
              onMovieReady({
                file: receivedFile,
                objectUrl,
                name: activeMetadata.fileName,
                sizeBytes: receivedFile.size,
                source: 'received_opfs',
                transferId: targetTransferId,
              });
            },
            onError: (msg) => {
              if (activeSessionTransferIdRef.current !== targetTransferId) return;
              setLocalError(msg);
              reportTransferProgress({
                transferId: targetTransferId,
                status: 'failed',
                bytesTransferred: currentBytesRef.current,
                reason: msg,
              });
            },
          },
        );

        sessionRef.current = session;

        if (pendingOfferRef.current?.transferId === targetTransferId) {
          const offer = pendingOfferRef.current.sdp;
          pendingOfferRef.current = null;
          void session.handleOffer(offer);
        }
      }
    }
  }, [
    activeTransferId,
    activeTransferStatus,
    activeSenderId,
    activeReceiverId,
    activeMetadata,
    participantId,
    acknowledgeTransferBytes,
    onMovieReady,
    reportTransferProgress,
    resetMetrics,
    sendAnswer,
    sendIceCandidate,
    sendOffer,
    updateMetrics,
  ]);

  // Restore completed OPFS movie after reconnect or tab recovery
  useEffect(() => {
    if (selectedMovie || !room?.roomId) return;

    const candidate: StoredOpfsRecord | null =
      activeTransfer &&
      activeTransfer.status === 'completed' &&
      participantId &&
      activeTransfer.receiverId === participantId
        ? {
            transferId: activeTransfer.transferId,
            fileName: activeTransfer.metadata.fileName,
            fileSizeBytes: activeTransfer.metadata.fileSizeBytes,
          }
        : readStoredOpfsRecord(room.roomId);

    if (!candidate) return;

    const attemptKey = `${room.roomId}:${candidate.transferId}`;
    if (attemptedRestoreRef.current === attemptKey) return;

    let cancelled = false;
    void loadOpfsMovie(
      candidate.transferId,
      candidate.fileName,
      candidate.fileSizeBytes,
    ).then((restoredFile) => {
      if (cancelled) return;
      attemptedRestoreRef.current = attemptKey;
      if (!restoredFile) {
        clearStoredOpfsRecord(room.roomId);
        return;
      }
      const objectUrl = URL.createObjectURL(restoredFile);
      onMovieReady({
        file: restoredFile,
        objectUrl,
        name: candidate.fileName,
        sizeBytes: restoredFile.size,
        source: 'received_opfs',
        transferId: candidate.transferId,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [selectedMovie, room?.roomId, activeTransfer, participantId, onMovieReady]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      activeSessionTransferIdRef.current = null;
      if (sessionRef.current) {
        void sessionRef.current.cancel();
        sessionRef.current = null;
      }
    };
  }, []);

  const initiateTransfer = useCallback(
    async (receiverId: string, file: File): Promise<{ ok: boolean; error?: string }> => {
      setLocalError(null);
      const chunkSizeBytes = TRANSFER_CONFIG.chunkSizeBytes;
      const metadata: TransferMetadata = {
        fileName: file.name,
        fileSizeBytes: file.size,
        mimeType: 'video/mp4',
        chunkSizeBytes,
        totalChunks: Math.ceil(file.size / chunkSizeBytes),
      };

      const res = await requestTransfer(receiverId, metadata);
      if (!res.ok) {
        setLocalError(res.error ?? 'Could not initiate transfer.');
        return { ok: false, error: res.error };
      }
      return { ok: true };
    },
    [requestTransfer],
  );

  const acceptIncomingTransfer = useCallback(
    async (transfer: ActiveTransferSummary) => {
      if (!opfsCapability.supported) {
        const msg = opfsCapability.reason ?? 'Browser storage is unsupported.';
        setLocalError(msg);
        await respondToTransfer(transfer.transferId, false, msg);
        return;
      }
      setLocalError(null);
      await respondToTransfer(transfer.transferId, true);
    },
    [opfsCapability, respondToTransfer],
  );

  const rejectIncomingTransfer = useCallback(
    async (transfer: ActiveTransferSummary) => {
      await respondToTransfer(transfer.transferId, false, 'Declined by receiver.');
    },
    [respondToTransfer],
  );

  const cancelActiveTransfer = useCallback(
    async (transferId: string) => {
      activeSessionTransferIdRef.current = null;
      if (sessionRef.current) {
        await sessionRef.current.cancel();
        sessionRef.current = null;
      }
      await cancelTransfer(transferId);
    },
    [cancelTransfer],
  );

  const dismissFinishedTransfer = useCallback(
    async (transferId: string) => {
      setLocalError(null);
      resetMetrics();
      await clearTransfer(transferId);
    },
    [clearTransfer, resetMetrics],
  );

  const deleteSavedMovie = useCallback(
    async (transferId: string) => {
      if (room?.roomId) {
        clearStoredOpfsRecord(room.roomId);
      }
      await deleteOpfsMovie(transferId);
      if (selectedMovie?.transferId === transferId) {
        onMovieReady(null);
      }
    },
    [onMovieReady, room?.roomId, selectedMovie?.transferId],
  );

  return {
    activeTransfer,
    opfsCapability,
    senderQueuedBytes,
    receiverWrittenBytes,
    metrics,
    localError,
    initiateTransfer,
    acceptIncomingTransfer,
    rejectIncomingTransfer,
    cancelActiveTransfer,
    dismissFinishedTransfer,
    deleteSavedMovie,
  };
}
