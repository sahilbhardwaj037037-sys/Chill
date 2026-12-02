import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  ActiveTransferSummary,
  ChatMessage,
  ConnectionPhase,
  CreateRoomResult,
  JoinRoomResult,
  PlaybackCommandPayload,
  PlaybackCommandResult,
  RoomPlaybackState,
  RoomState,
  SendMessageResult,
  TransferActionResult,
  TransferMetadata,
  TransferProgressPayload,
  TransferRequestResult,
  WebRTCIceCandidatePayload,
  WebRTCSessionDescriptionPayload,
} from '../../../shared/types/room';
import { getSocket } from '../services/socket';

export interface WebRTCSignalingCallbacks {
  onOffer: (payload: {
    transferId: string;
    fromId: string;
    sdp: WebRTCSessionDescriptionPayload['sdp'];
  }) => void;
  onAnswer: (payload: {
    transferId: string;
    fromId: string;
    sdp: WebRTCSessionDescriptionPayload['sdp'];
  }) => void;
  onIceCandidate: (payload: {
    transferId: string;
    fromId: string;
    candidate: WebRTCIceCandidatePayload['candidate'];
  }) => void;
}

interface SocketContextValue {
  phase: ConnectionPhase;
  room: RoomState | null;
  participantId: string | null;
  lastError: string | null;
  recoveryError: string | null;
  createRoom: (hostName: string) => Promise<CreateRoomResult>;
  joinRoom: (roomId: string, name: string) => Promise<JoinRoomResult>;
  leaveRoom: () => void;
  sendMessage: (text: string) => Promise<SendMessageResult>;
  reconnect: () => void;

  requestTransfer: (
    receiverId: string,
    metadata: TransferMetadata,
  ) => Promise<TransferRequestResult>;
  respondToTransfer: (
    transferId: string,
    accepted: boolean,
    reason?: string,
  ) => Promise<TransferActionResult>;
  cancelTransfer: (
    transferId: string,
    reason?: string,
  ) => Promise<TransferActionResult>;
  reportTransferProgress: (payload: TransferProgressPayload) => void;
  acknowledgeTransferBytes: (transferId: string, confirmedBytes: number) => void;
  clearTransfer: (transferId: string) => Promise<TransferActionResult>;

  clockOffsetMs: number;
  sendPlaybackCommand: (payload: PlaybackCommandPayload) => Promise<PlaybackCommandResult>;
  requestPlaybackSync: () => void;

  sendOffer: (
    transferId: string,
    targetId: string,
    sdp: RTCSessionDescriptionInit,
  ) => void;
  sendAnswer: (
    transferId: string,
    targetId: string,
    sdp: RTCSessionDescriptionInit,
  ) => void;
  sendIceCandidate: (
    transferId: string,
    targetId: string,
    candidate: RTCIceCandidateInit,
  ) => void;
  registerSignalingCallbacks: (cbs: WebRTCSignalingCallbacks | null) => void;
}

const SocketContext = createContext<SocketContextValue | null>(null);

export function SocketProvider({ children }: { children: ReactNode }) {
  const socket = useMemo(() => getSocket(), []);
  const [phase, setPhase] = useState<ConnectionPhase>('idle');
  const [room, setRoom] = useState<RoomState | null>(null);
  const [participantId, setParticipantId] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const signalingCallbacksRef = useRef<WebRTCSignalingCallbacks | null>(null);
  const sessionRef = useRef<{
    roomId: string;
    participantId: string;
    reconnectToken: string;
  } | null>(null);
  const rejoinInFlightRef = useRef(false);
  const hasRttClockSampleRef = useRef(false);

  const ensureConnected = useCallback((): Promise<void> => {
    if (socket.connected) {
      setPhase('connected');
      return Promise.resolve();
    }

    setPhase('connecting');
    setLastError(null);

    return new Promise((resolve, reject) => {
      const onConnect = () => {
        cleanup();
        setPhase('connected');
        resolve();
      };

      const onError = (err: Error) => {
        cleanup();
        setPhase('connection_lost');
        setLastError(err.message || 'Unable to connect to Chill server.');
        reject(err);
      };

      const cleanup = () => {
        socket.off('connect', onConnect);
        socket.off('connect_error', onError);
      };

      socket.once('connect', onConnect);
      socket.once('connect_error', onError);
      socket.connect();
    });
  }, [socket]);

  useEffect(() => {
    const syncClockAndPlayback = () => {
      const t0 = Date.now();
      socket.emit('playback:ping', ({ serverNow }) => {
        const rtt = Date.now() - t0;
        const estimatedServerAtRecv = serverNow + rtt / 2;
        hasRttClockSampleRef.current = true;
        setClockOffsetMs(estimatedServerAtRecv - Date.now());
      });
      socket.emit('playback:sync-request', (res) => {
        if (!res) return;
        if (!hasRttClockSampleRef.current) {
          const estimatedOffset = res.serverNow - Date.now();
          setClockOffsetMs((prev) => (prev === 0 ? estimatedOffset : prev));
        }
        setRoom((prev) => {
          if (!prev || !res.playback) return prev;
          if (prev.playback && res.playback.seq < prev.playback.seq) return prev;
          return { ...prev, playback: res.playback };
        });
      });
    };

    const onConnect = () => {
      const saved = sessionRef.current;
      if (saved) {
        if (rejoinInFlightRef.current) return;
        rejoinInFlightRef.current = true;
        setPhase('reconnecting');

        socket.emit(
          'room:rejoin',
          {
            roomId: saved.roomId,
            participantId: saved.participantId,
            reconnectToken: saved.reconnectToken,
          },
          (res) => {
            rejoinInFlightRef.current = false;
            if (res.ok && res.room && res.participantId) {
              sessionRef.current = {
                roomId: res.room.roomId,
                participantId: res.participantId,
                reconnectToken: res.reconnectToken ?? saved.reconnectToken,
              };
              setRoom(res.room);
              setParticipantId(res.participantId);
              setPhase('connected');
              setLastError(null);
              setRecoveryError(null);
              syncClockAndPlayback();
            } else {
              sessionRef.current = null;
              setRoom(null);
              setParticipantId(null);
              setPhase('connected');
              setRecoveryError(
                res.error ?? 'Your room session expired or this room has ended.',
              );
            }
          },
        );
        return;
      }

      setPhase('connected');
      setLastError(null);
      syncClockAndPlayback();
    };

    const onDisconnect = () => {
      setPhase('reconnecting');
    };

    const onReconnectAttempt = () => {
      setPhase('reconnecting');
    };

    const onReconnectFailed = () => {
      setPhase('connection_lost');
      setLastError('Connection lost. Please check your network and retry.');
    };

    const onRoomUpdated = (updated: RoomState) => {
      setRoom(updated);
    };

    const onChatMessage = (message: ChatMessage) => {
      setRoom((prev) => {
        if (!prev || prev.roomId !== message.roomId) return prev;
        if (prev.messages.some((m) => m.id === message.id)) return prev;
        return {
          ...prev,
          messages: [...prev.messages, message],
        };
      });
    };

    const onRoomClosed = (reason: string) => {
      sessionRef.current = null;
      setRoom(null);
      setParticipantId(null);
      setLastError(reason);
      setRecoveryError(reason);
    };

    const onTransferUpdated = (transfer: ActiveTransferSummary | null) => {
      setRoom((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          activeTransfer: transfer,
        };
      });
    };

    const onPlaybackState = ({
      playback,
      serverNow,
    }: {
      playback: RoomPlaybackState;
      serverNow: number;
    }) => {
      if (!hasRttClockSampleRef.current) {
        setClockOffsetMs(serverNow - Date.now());
      }
      setRoom((prev) => {
        if (!prev) return prev;
        if (prev.playback && playback.seq < prev.playback.seq) return prev;
        return {
          ...prev,
          playback,
        };
      });
    };

    const onWebRTCOffer = (payload: {
      transferId: string;
      fromId: string;
      sdp: WebRTCSessionDescriptionPayload['sdp'];
    }) => {
      signalingCallbacksRef.current?.onOffer(payload);
    };

    const onWebRTCAnswer = (payload: {
      transferId: string;
      fromId: string;
      sdp: WebRTCSessionDescriptionPayload['sdp'];
    }) => {
      signalingCallbacksRef.current?.onAnswer(payload);
    };

    const onWebRTCIce = (payload: {
      transferId: string;
      fromId: string;
      candidate: WebRTCIceCandidatePayload['candidate'];
    }) => {
      signalingCallbacksRef.current?.onIceCandidate(payload);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.io.on('reconnect_attempt', onReconnectAttempt);
    socket.io.on('reconnect_failed', onReconnectFailed);
    socket.on('room:updated', onRoomUpdated);
    socket.on('chat:message', onChatMessage);
    socket.on('room:closed', onRoomClosed);
    socket.on('transfer:updated', onTransferUpdated);
    socket.on('playback:state', onPlaybackState);
    socket.on('webrtc:offer', onWebRTCOffer);
    socket.on('webrtc:answer', onWebRTCAnswer);
    socket.on('webrtc:ice-candidate', onWebRTCIce);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.io.off('reconnect_attempt', onReconnectAttempt);
      socket.io.off('reconnect_failed', onReconnectFailed);
      socket.off('room:updated', onRoomUpdated);
      socket.off('chat:message', onChatMessage);
      socket.off('room:closed', onRoomClosed);
      socket.off('transfer:updated', onTransferUpdated);
      socket.off('playback:state', onPlaybackState);
      socket.off('webrtc:offer', onWebRTCOffer);
      socket.off('webrtc:answer', onWebRTCAnswer);
      socket.off('webrtc:ice-candidate', onWebRTCIce);
    };
  }, [socket]);

  const createRoom = useCallback(
    async (hostName: string): Promise<CreateRoomResult> => {
      try {
        await ensureConnected();
      } catch {
        return { ok: false, error: 'Unable to reach the Chill server.' };
      }

      return new Promise((resolve) => {
        socket.emit('room:create', { hostName }, (res) => {
          if (res.ok && res.room && res.participantId && res.reconnectToken) {
            sessionRef.current = {
              roomId: res.room.roomId,
              participantId: res.participantId,
              reconnectToken: res.reconnectToken,
            };
            setRoom(res.room);
            setParticipantId(res.participantId);
            setLastError(null);
            setRecoveryError(null);
          }
          resolve(res);
        });
      });
    },
    [ensureConnected, socket],
  );

  const joinRoom = useCallback(
    async (roomId: string, name: string): Promise<JoinRoomResult> => {
      try {
        await ensureConnected();
      } catch {
        return { ok: false, error: 'Unable to reach the Chill server.' };
      }

      return new Promise((resolve) => {
        socket.emit('room:join', { roomId, name }, (res) => {
          if (res.ok && res.room && res.participantId && res.reconnectToken) {
            sessionRef.current = {
              roomId: res.room.roomId,
              participantId: res.participantId,
              reconnectToken: res.reconnectToken,
            };
            setRoom(res.room);
            setParticipantId(res.participantId);
            setLastError(null);
            setRecoveryError(null);
          }
          resolve(res);
        });
      });
    },
    [ensureConnected, socket],
  );

  const leaveRoom = useCallback(() => {
    if (room) {
      socket.emit('room:leave', { roomId: room.roomId });
    }
    sessionRef.current = null;
    setRoom(null);
    setParticipantId(null);
    setRecoveryError(null);
  }, [room, socket]);

  const sendMessage = useCallback(
    (text: string): Promise<SendMessageResult> => {
      if (!room) {
        return Promise.resolve({ ok: false, error: 'Not in a room.' });
      }
      return new Promise((resolve) => {
        socket.emit('chat:send', { roomId: room.roomId, text }, (res) => {
          resolve(res ?? { ok: true });
        });
      });
    },
    [room, socket],
  );

  const reconnect = useCallback(() => {
    setPhase('connecting');
    setLastError(null);
    socket.connect();
  }, [socket]);

  const requestTransfer = useCallback(
    (receiverId: string, metadata: TransferMetadata): Promise<TransferRequestResult> => {
      return new Promise((resolve) => {
        socket.emit('transfer:request', { receiverId, metadata }, (res) => {
          resolve(res);
        });
      });
    },
    [socket],
  );

  const respondToTransfer = useCallback(
    (
      transferId: string,
      accepted: boolean,
      reason?: string,
    ): Promise<TransferActionResult> => {
      return new Promise((resolve) => {
        socket.emit('transfer:respond', { transferId, accepted, reason }, (res) => {
          resolve(res ?? { ok: true });
        });
      });
    },
    [socket],
  );

  const cancelTransfer = useCallback(
    (transferId: string, reason?: string): Promise<TransferActionResult> => {
      return new Promise((resolve) => {
        socket.emit('transfer:cancel', { transferId, reason }, (res) => {
          resolve(res ?? { ok: true });
        });
      });
    },
    [socket],
  );

  const reportTransferProgress = useCallback(
    (payload: TransferProgressPayload) => {
      socket.emit('transfer:progress', payload);
    },
    [socket],
  );

  const acknowledgeTransferBytes = useCallback(
    (transferId: string, confirmedBytes: number) => {
      socket.emit('transfer:ack', { transferId, confirmedBytes });
    },
    [socket],
  );

  const clearTransfer = useCallback(
    (transferId: string): Promise<TransferActionResult> => {
      return new Promise((resolve) => {
        socket.emit('transfer:clear', { transferId }, (res) => {
          resolve(res ?? { ok: true });
        });
      });
    },
    [socket],
  );

  const sendPlaybackCommand = useCallback(
    (payload: PlaybackCommandPayload): Promise<PlaybackCommandResult> => {
      return new Promise((resolve) => {
        socket.emit('playback:command', payload, (res) => {
          resolve(res ?? { ok: true });
        });
      });
    },
    [socket],
  );

  const requestPlaybackSync = useCallback(() => {
    socket.emit('playback:sync-request', (res) => {
      if (!res) return;
      if (!hasRttClockSampleRef.current) {
        setClockOffsetMs(res.serverNow - Date.now());
      }
      setRoom((prev) => {
        if (!prev || !res.playback) return prev;
        if (prev.playback && res.playback.seq < prev.playback.seq) return prev;
        return { ...prev, playback: res.playback };
      });
    });
  }, [socket]);

  const sendOffer = useCallback(
    (transferId: string, targetId: string, sdp: RTCSessionDescriptionInit) => {
      if (!sdp.type || (sdp.type !== 'offer' && sdp.type !== 'answer')) return;
      socket.emit('webrtc:offer', {
        transferId,
        targetId,
        sdp: { type: sdp.type, sdp: sdp.sdp },
      });
    },
    [socket],
  );

  const sendAnswer = useCallback(
    (transferId: string, targetId: string, sdp: RTCSessionDescriptionInit) => {
      if (!sdp.type || (sdp.type !== 'offer' && sdp.type !== 'answer')) return;
      socket.emit('webrtc:answer', {
        transferId,
        targetId,
        sdp: { type: sdp.type, sdp: sdp.sdp },
      });
    },
    [socket],
  );

  const sendIceCandidate = useCallback(
    (transferId: string, targetId: string, candidate: RTCIceCandidateInit) => {
      socket.emit('webrtc:ice-candidate', {
        transferId,
        targetId,
        candidate: {
          candidate: candidate.candidate,
          sdpMid: candidate.sdpMid,
          sdpMLineIndex: candidate.sdpMLineIndex,
          usernameFragment: candidate.usernameFragment,
        },
      });
    },
    [socket],
  );

  const registerSignalingCallbacks = useCallback(
    (cbs: WebRTCSignalingCallbacks | null) => {
      signalingCallbacksRef.current = cbs;
    },
    [],
  );

  const value = useMemo<SocketContextValue>(
    () => ({
      phase,
      room,
      participantId,
      lastError,
      recoveryError,
      createRoom,
      joinRoom,
      leaveRoom,
      sendMessage,
      reconnect,
      requestTransfer,
      respondToTransfer,
      cancelTransfer,
      reportTransferProgress,
      acknowledgeTransferBytes,
      clearTransfer,
      clockOffsetMs,
      sendPlaybackCommand,
      requestPlaybackSync,
      sendOffer,
      sendAnswer,
      sendIceCandidate,
      registerSignalingCallbacks,
    }),
    [
      phase,
      room,
      participantId,
      lastError,
      recoveryError,
      createRoom,
      joinRoom,
      leaveRoom,
      sendMessage,
      reconnect,
      requestTransfer,
      respondToTransfer,
      cancelTransfer,
      reportTransferProgress,
      acknowledgeTransferBytes,
      clearTransfer,
      clockOffsetMs,
      sendPlaybackCommand,
      requestPlaybackSync,
      sendOffer,
      sendAnswer,
      sendIceCandidate,
      registerSignalingCallbacks,
    ],
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket(): SocketContextValue {
  const ctx = useContext(SocketContext);
  if (!ctx) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return ctx;
}
