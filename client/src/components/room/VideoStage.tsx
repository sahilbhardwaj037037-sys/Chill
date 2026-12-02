import { useEffect, useRef, useState } from 'react';
import {
  Film,
  Maximize2,
  MessageSquare,
  MessageSquareOff,
  Minimize2,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChatMessage } from '../../../../shared/types/room';
import type { SelectedMovie } from '../../hooks/useMovieTransfer';
import { usePlaybackSync } from '../../hooks/usePlaybackSync';

interface VideoStageProps {
  movie: SelectedMovie | null;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onEnterNativeFullscreen?: () => void;
  floatingMessages: ChatMessage[];
  showFloatingChat: boolean;
  onToggleFloatingChat: () => void;
  onOpenChatDrawer?: () => void;
  unreadCount?: number;
  playTrigger?: number;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hours = Math.floor(mins / 60);
  if (hours > 0) {
    return `${hours}:${String(mins % 60).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function VideoStage({
  movie,
  isFullscreen,
  onToggleFullscreen,
  onEnterNativeFullscreen,
  floatingMessages,
  showFloatingChat,
  onToggleFloatingChat,
  onOpenChatDrawer,
  unreadCount = 0,
  playTrigger = 0,
}: VideoStageProps) {
  const fullscreenButtonExits = isFullscreen && !onEnterNativeFullscreen;
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [decodeError, setDecodeError] = useState<string | null>(null);

  const {
    autoplayBlocked,
    mismatchMediaName,
    syncLabel,
    onVideoLoadedMetadata,
    emitPlay,
    emitPause,
    emitSeek,
    emitEnded,
    retryBlockedPlay,
  } = usePlaybackSync(videoRef, movie);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setDecodeError(null);
  }, [movie?.objectUrl]);

  useEffect(() => {
    if (!playTrigger || !movie || !videoRef.current) return;
    const video = videoRef.current;
    setDecodeError(null);
    void video
      .play()
      .then(() => {
        emitPlay(video.currentTime);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setDecodeError('Playback was blocked or the MP4 codec is unsupported.');
      });
  }, [playTrigger, movie, emitPlay]);

  const scheduleHideControls = () => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
    }
    setControlsVisible(true);
    if (isPlaying) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 3000);
    }
  };

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!video || !movie) return;

    if (video.paused) {
      setDecodeError(null);
      try {
        await video.play();
        setIsPlaying(true);
        scheduleHideControls();
        emitPlay(video.currentTime);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setDecodeError('Playback was blocked or the MP4 codec is unsupported.');
      }
    } else {
      video.pause();
      setIsPlaying(false);
      setControlsVisible(true);
      emitPause(video.currentTime);
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const handleSeek = (nextTime: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
    emitSeek(nextTime);
  };

  return (
    <div
      onMouseMove={scheduleHideControls}
      onTouchStart={scheduleHideControls}
      className={
        isFullscreen
          ? 'relative flex-1 min-w-0 min-h-0 h-full w-full flex items-center justify-center bg-black select-none overflow-hidden'
          : 'relative w-full aspect-video max-h-[38dvh] lg:max-h-[calc(100dvh-3.5rem)] overflow-hidden rounded-none lg:rounded-2xl bg-black border-b lg:border border-[var(--border-subtle)] select-none'
      }
    >
      {movie ? (
        <video
          ref={videoRef}
          src={movie.objectUrl}
          playsInline
          onClick={togglePlay}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            setDuration(e.currentTarget.duration);
            onVideoLoadedMetadata();
          }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => {
            setIsPlaying(false);
            setControlsVisible(true);
          }}
          onEnded={(e) => {
            setIsPlaying(false);
            setControlsVisible(true);
            emitEnded(
              Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0
                ? e.currentTarget.duration
                : e.currentTarget.currentTime,
            );
          }}
          onError={() =>
            setDecodeError(
              'Unable to play this MP4. Ensure it uses H.264/AAC encoding.',
            )
          }
          className="h-full w-full object-contain bg-black cursor-pointer"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center text-white/85 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.06),transparent_65%)]">
          <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-white">
            <Film className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="text-sm sm:text-base font-semibold">
            Ready for movie night
          </p>
          <p className="mt-1 max-w-sm text-xs text-white/60">
            Select a local MP4 file below to preview playback. Synchronized P2P
            streaming arrives in Stage 2.
          </p>
        </div>
      )}

      {decodeError && (
        <div
          role="alert"
          className="absolute inset-x-4 top-1/2 -translate-y-1/2 mx-auto max-w-md rounded-xl bg-black/85 border border-red-500/40 px-4 py-3 text-center text-xs text-white"
        >
          {decodeError}
        </div>
      )}

      {autoplayBlocked && movie && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/45">
          <button
            type="button"
            onClick={() => void retryBlockedPlay()}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-semibold text-white shadow-lg hover:bg-[var(--accent-hover)] cursor-pointer"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>Tap to sync playback</span>
          </button>
        </div>
      )}

      {mismatchMediaName && (
        <div
          role="status"
          className="pointer-events-none absolute top-3 left-3 z-20 rounded-lg bg-black/75 border border-amber-500/40 px-2.5 py-1 text-[11px] text-amber-200"
        >
          Room is playing {mismatchMediaName}
        </div>
      )}

      {syncLabel && !mismatchMediaName && !isFullscreen && (
        <div
          aria-live="polite"
          className={`pointer-events-none absolute top-2.5 right-2.5 z-20 rounded-md bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white/85 transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {syncLabel}
        </div>
      )}

      {/* Optional auto-dismissing floating chat messages (landscape/fullscreen) */}
      {isFullscreen && showFloatingChat && floatingMessages.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute bottom-16 left-4 right-16 z-20 flex flex-col items-start gap-1.5"
        >
          {floatingMessages.map((msg) => (
            <div
              key={msg.id}
              className="animate-float-message max-w-xs sm:max-w-sm rounded-xl bg-black/75 border border-white/15 px-3 py-1.5 text-xs text-white shadow-lg"
            >
              <span className="font-semibold text-white/95 mr-1.5">
                {msg.senderName}:
              </span>
              <span className="text-white/85">{msg.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* Top overlay bar in fullscreen/landscape */}
      {isFullscreen && (
        <div
          className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 to-transparent px-4 py-3 transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="min-w-0">
            <p className="truncate text-xs sm:text-sm font-semibold text-white">
              {movie ? movie.name : 'Chill Cinema'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleFloatingChat}
              aria-pressed={showFloatingChat}
              aria-label={
                showFloatingChat
                  ? 'Hide floating chat messages'
                  : 'Show floating chat messages'
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-medium text-white backdrop-blur-sm hover:bg-white/25 cursor-pointer"
            >
              {showFloatingChat ? (
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <MessageSquareOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {showFloatingChat ? 'Floating On' : 'Floating Off'}
              </span>
            </button>

            {onOpenChatDrawer && (
              <button
                type="button"
                onClick={onOpenChatDrawer}
                aria-label="Toggle chat panel"
                className="relative inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/25 cursor-pointer"
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Chat</span>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-[var(--accent)] px-1.5 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label="Exit fullscreen"
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm hover:bg-white/25 cursor-pointer"
            >
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Exit</span>
            </button>
          </div>
        </div>
      )}

      {/* Bottom playback controls */}
      <div
        className={`absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3.5 py-3 transition-opacity duration-200 ${
          controlsVisible || !movie ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {movie && (
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.5}
            value={currentTime}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="Seek video"
            className="h-1.5 w-full cursor-pointer accent-[var(--accent)]"
          />
        )}

        <div className="flex items-center justify-between gap-3 text-white">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              disabled={!movie}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-40 cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleMute}
              disabled={!movie}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-40 cursor-pointer"
            >
              {isMuted ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {movie && (
              <span className="text-[11px] font-mono text-white/85">
                {formatDuration(currentTime)} / {formatDuration(duration)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onEnterNativeFullscreen ?? onToggleFullscreen}
              aria-label={fullscreenButtonExits ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/15 px-2.5 text-xs font-medium hover:bg-white/25 cursor-pointer"
            >
              {fullscreenButtonExits ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {fullscreenButtonExits ? 'Exit' : 'Fullscreen'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
