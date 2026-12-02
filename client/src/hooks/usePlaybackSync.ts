import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { RoomPlaybackState } from '../../../shared/types/room';
import { useSocket } from '../context/SocketContext';
import type { SelectedMovie } from './useMovieTransfer';

const DRIFT_CHECK_INTERVAL_MS = 1500;
const DRIFT_IGNORE_SECONDS = 0.25;
const DRIFT_SEEK_THRESHOLD_SECONDS = 1.2;

export function getMovieMediaId(movie: SelectedMovie | null): string | null {
  if (!movie) return null;
  return `${movie.name}::${movie.sizeBytes}`;
}

export function computeExpectedPosition(
  playback: RoomPlaybackState,
  clockOffsetMs: number,
  nowMs: number = Date.now(),
): number {
  if (!playback.isPlaying) {
    return playback.positionSeconds;
  }
  const elapsedSeconds = Math.max(
    0,
    (nowMs + clockOffsetMs - playback.updatedAt) / 1000,
  );
  return playback.positionSeconds + elapsedSeconds;
}

export function usePlaybackSync(
  videoRef: RefObject<HTMLVideoElement | null>,
  movie: SelectedMovie | null,
) {
  const { room, participantId, clockOffsetMs, sendPlaybackCommand } = useSocket();
  const playback = room?.playback ?? null;
  const movieMediaId = getMovieMediaId(movie);

  const lastAppliedSeqRef = useRef<number>(0);
  const clockOffsetRef = useRef<number>(clockOffsetMs);
  clockOffsetRef.current = clockOffsetMs;

  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [syncLabel, setSyncLabel] = useState<string | null>(null);

  const mediaMatches = Boolean(
    playback && movieMediaId && playback.mediaId === movieMediaId,
  );
  const mismatchMediaName =
    playback && movieMediaId && playback.mediaId !== movieMediaId
      ? playback.mediaName
      : null;

  const applyRemotePlayback = useCallback(
    async (state: RoomPlaybackState) => {
      const video = videoRef.current;
      if (!video || !movieMediaId || state.mediaId !== movieMediaId) return;

      const rawTarget = computeExpectedPosition(state, clockOffsetRef.current);
      const maxDuration =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : Infinity;
      const targetPos = Math.max(0, Math.min(rawTarget, maxDuration));

      if (Math.abs(video.currentTime - targetPos) > 0.35) {
        video.currentTime = targetPos;
      }

      if (state.isPlaying) {
        if (video.paused) {
          try {
            await video.play();
            setAutoplayBlocked(false);
          } catch {
            setAutoplayBlocked(true);
          }
        }
      } else {
        video.playbackRate = 1.0;
        if (!video.paused) {
          video.pause();
        }
        setAutoplayBlocked(false);
      }

      setSyncLabel(
        `${state.actorName} ${state.isPlaying ? 'playing' : 'paused'}`,
      );
    },
    [movieMediaId, videoRef],
  );

  // Apply remote playback state on seq updates or when matching movie loads
  useEffect(() => {
    if (!playback || !movieMediaId) {
      lastAppliedSeqRef.current = 0;
      setAutoplayBlocked(false);
      setSyncLabel(null);
      return;
    }

    if (playback.mediaId !== movieMediaId) {
      return;
    }

    if (playback.seq !== lastAppliedSeqRef.current) {
      lastAppliedSeqRef.current = playback.seq;
      // Do not re-apply our own command back onto the local <video> element
      if (participantId && playback.actorId === participantId) {
        setSyncLabel(
          `${playback.actorName} ${playback.isPlaying ? 'playing' : 'paused'}`,
        );
        return;
      }
      void applyRemotePlayback(playback);
    }
  }, [playback, movieMediaId, participantId, applyRemotePlayback]);

  // Also sync when video metadata finishes loading (late join / movie just arrived)
  const onVideoLoadedMetadata = useCallback(() => {
    if (playback && movieMediaId && playback.mediaId === movieMediaId) {
      lastAppliedSeqRef.current = playback.seq;
      void applyRemotePlayback(playback);
    }
  }, [playback, movieMediaId, applyRemotePlayback]);

  // Periodic drift correction while playing
  useEffect(() => {
    if (!playback || !playback.isPlaying || !mediaMatches) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.paused || video.seeking) return;

      const rawExpected = computeExpectedPosition(
        playback,
        clockOffsetRef.current,
      );
      const maxDuration =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : Infinity;
      const expected = Math.max(0, Math.min(rawExpected, maxDuration));
      const drift = expected - video.currentTime;
      const absDrift = Math.abs(drift);

      if (absDrift < DRIFT_IGNORE_SECONDS) {
        if (video.playbackRate !== 1.0) {
          video.playbackRate = 1.0;
        }
      } else if (absDrift <= DRIFT_SEEK_THRESHOLD_SECONDS) {
        // Gentle temporary rate nudge for small drift
        video.playbackRate = drift > 0 ? 1.04 : 0.96;
      } else {
        // Larger drift: seek directly rather than distorting playback speed
        video.playbackRate = 1.0;
        video.currentTime = expected;
      }
    }, DRIFT_CHECK_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [playback, mediaMatches, videoRef]);

  const emitPlay = useCallback(
    (positionSeconds: number) => {
      if (!movie || !movieMediaId) return;
      setAutoplayBlocked(false);
      void sendPlaybackCommand({
        mediaId: movieMediaId,
        mediaName: movie.name,
        action: 'play',
        positionSeconds: Math.max(0, positionSeconds),
      });
    },
    [movie, movieMediaId, sendPlaybackCommand],
  );

  const emitPause = useCallback(
    (positionSeconds: number) => {
      if (!movie || !movieMediaId) return;
      setAutoplayBlocked(false);
      void sendPlaybackCommand({
        mediaId: movieMediaId,
        mediaName: movie.name,
        action: 'pause',
        positionSeconds: Math.max(0, positionSeconds),
      });
    },
    [movie, movieMediaId, sendPlaybackCommand],
  );

  const emitSeek = useCallback(
    (positionSeconds: number) => {
      if (!movie || !movieMediaId) return;
      void sendPlaybackCommand({
        mediaId: movieMediaId,
        mediaName: movie.name,
        action: 'seek',
        positionSeconds: Math.max(0, positionSeconds),
      });
    },
    [movie, movieMediaId, sendPlaybackCommand],
  );

  const emitEnded = useCallback(
    (positionSeconds: number) => {
      if (!movie || !movieMediaId) return;
      if (!playback?.isPlaying || playback.mediaId !== movieMediaId) return;
      void sendPlaybackCommand({
        mediaId: movieMediaId,
        mediaName: movie.name,
        action: 'ended',
        positionSeconds: Math.max(0, positionSeconds),
      });
    },
    [movie, movieMediaId, playback?.isPlaying, playback?.mediaId, sendPlaybackCommand],
  );

  const retryBlockedPlay = useCallback(async () => {
    if (!playback) return;
    await applyRemotePlayback(playback);
  }, [applyRemotePlayback, playback]);

  return {
    playback,
    autoplayBlocked,
    mismatchMediaName,
    syncLabel,
    onVideoLoadedMetadata,
    emitPlay,
    emitPause,
    emitSeek,
    emitEnded,
    retryBlockedPlay,
  };
}
