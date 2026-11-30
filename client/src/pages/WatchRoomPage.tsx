import { useEffect, useRef, useState } from 'react';
import {
  ChevronUp,
  Crown,
  Film,
  LogOut,
  MessageSquare,
  Share2,
  Users,
  X,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import type { ChatMessage } from '../../../shared/types/room';
import { ChatPanel } from '../components/room/ChatPanel';
import { MovieTransferPanel } from '../components/room/MovieTransferPanel';
import { ParticipantsList } from '../components/room/ParticipantsList';
import { ShareRoomDialog } from '../components/room/ShareRoomDialog';
import { VideoStage } from '../components/room/VideoStage';
import { BrandLogo } from '../components/ui/BrandLogo';
import { StatusBanner } from '../components/ui/StatusBanner';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { useSocket } from '../context/SocketContext';
import type { SelectedMovie } from '../hooks/useMovieTransfer';

export function WatchRoomPage() {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const {
    phase,
    room,
    participantId,
    lastError,
    recoveryError,
    leaveRoom,
    sendMessage,
    reconnect,
  } = useSocket();

  const stageWrapperRef = useRef<HTMLDivElement>(null);

  const [selectedMovie, setSelectedMovie] = useState<SelectedMovie | null>(null);
  const [playTrigger, setPlayTrigger] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [desktopTab, setDesktopTab] = useState<'chat' | 'people'>('chat');

  // Mobile portrait collapsible chat (YouTube Live style)
  const [portraitChatCollapsed, setPortraitChatCollapsed] = useState(false);

  // Mobile landscape / fullscreen state
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  const [showFloatingChat, setShowFloatingChat] = useState(true);
  const [floatingMessages, setFloatingMessages] = useState<ChatMessage[]>([]);
  const [unreadWhileDrawerClosed, setUnreadWhileDrawerClosed] = useState(0);
  const lastSeenMessageCountRef = useRef(0);

  // Redirect to Join page if user opens /room/:roomId directly without joining
  useEffect(() => {
    if (
      !room &&
      roomId &&
      !recoveryError &&
      phase !== 'connecting' &&
      phase !== 'reconnecting'
    ) {
      navigate(`/join/${roomId}`, { replace: true });
    }
  }, [room, roomId, recoveryError, phase, navigate]);

  // Revoke object URL on movie change or unmount
  useEffect(() => {
    return () => {
      if (selectedMovie?.objectUrl) {
        URL.revokeObjectURL(selectedMovie.objectUrl);
      }
    };
  }, [selectedMovie]);

  // Auto-detect mobile landscape orientation for theater mode
  useEffect(() => {
    const mq = window.matchMedia('(max-height: 500px) and (orientation: landscape)');
    const syncLandscape = () => {
      if (mq.matches) {
        setIsFullscreen(true);
      }
    };
    syncLandscape();
    mq.addEventListener('change', syncLandscape);
    return () => mq.removeEventListener('change', syncLandscape);
  }, []);

  // Sync native fullscreen exit (e.g. pressing Esc)
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
        setChatDrawerOpen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Track new messages for auto-fading floating chat & unread drawer badge
  useEffect(() => {
    if (!room) return;
    const total = room.messages.length;
    if (total <= lastSeenMessageCountRef.current) {
      lastSeenMessageCountRef.current = total;
      return;
    }

    const incoming = room.messages.slice(lastSeenMessageCountRef.current);
    lastSeenMessageCountRef.current = total;

    if (isFullscreen && !chatDrawerOpen) {
      setUnreadWhileDrawerClosed((c) => c + incoming.length);
    }

    if (isFullscreen && showFloatingChat && !chatDrawerOpen) {
      setFloatingMessages((prev) => [...prev, ...incoming].slice(-3));
      const timers = incoming.map((msg) =>
        window.setTimeout(() => {
          setFloatingMessages((prev) => prev.filter((m) => m.id !== msg.id));
        }, 4500),
      );
      return () => timers.forEach((t) => window.clearTimeout(t));
    }
  }, [room?.messages, isFullscreen, chatDrawerOpen, showFloatingChat, room]);

  // Clear floating messages when full chat panel opens so they don't duplicate
  useEffect(() => {
    if (chatDrawerOpen) {
      setFloatingMessages([]);
      setUnreadWhileDrawerClosed(0);
    }
  }, [chatDrawerOpen]);

  const handleToggleFullscreen = async () => {
    if (!isFullscreen) {
      setIsFullscreen(true);
      try {
        if (stageWrapperRef.current?.requestFullscreen) {
          await stageWrapperRef.current.requestFullscreen();
        }
      } catch {
        // Fallback to CSS fixed theater mode (e.g. iOS Safari)
      }
    } else {
      setIsFullscreen(false);
      setChatDrawerOpen(false);
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // Ignore
        }
      }
    }
  };

  const handleLeave = () => {
    leaveRoom();
    navigate('/');
  };

  if (!room) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-4 bg-[var(--bg-canvas)]">
        <div className="w-full max-w-md space-y-4">
          {recoveryError ? (
            <>
              <StatusBanner
                kind="room_unavailable"
                message={recoveryError}
                onRetry={() => navigate(roomId ? `/join/${roomId}` : '/')}
                actionLabel={roomId ? 'Rejoin Room' : 'Back to Home'}
              />
            </>
          ) : (
            <StatusBanner kind="connecting" message="Entering watch room…" />
          )}
        </div>
      </div>
    );
  }

  const currentParticipant = room.participants.find((p) => p.id === participantId);
  const isHost = Boolean(currentParticipant?.isHost);
  const waitingForPeer = room.participants.length < 2;

  return (
    <div
      ref={stageWrapperRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-40 h-screen h-dvh w-screen overflow-hidden flex flex-col bg-black text-[var(--text-primary)]'
          : 'h-screen h-dvh overflow-hidden flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]'
      }
    >
      {/* Top Bar (hidden in fullscreen/landscape theater mode) */}
      {!isFullscreen && (
        <header className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 backdrop-blur-md">
          <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-3 py-2 lg:py-2.5 sm:px-5">
            <div className="flex items-center gap-3 min-w-0">
              <BrandLogo size="sm" asLink={false} />

              <div className="hidden sm:flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs">
                <span className="text-[var(--text-muted)]">Room</span>
                <code className="font-bold tracking-wider text-[var(--text-primary)]">
                  {room.roomId}
                </code>
              </div>

              {isHost && (
                <span className="hidden md:inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                  <Crown className="h-3 w-3" aria-hidden="true" />
                  <span>Host</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Invite</span>
              </button>

              <ThemeToggle compact />

              <button
                type="button"
                onClick={handleLeave}
                aria-label="Leave room"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Leave</span>
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Main Content Area */}
      <main
        className={
          isFullscreen
            ? 'flex-1 min-h-0 min-w-0 flex flex-col min-[520px]:flex-row w-full h-full overflow-hidden'
            : 'flex-1 min-h-0 flex flex-col lg:flex-row mx-auto w-full max-w-[1600px] overflow-hidden'
        }
      >
        {/* Left / Top: Video Stage + Movie Info + Status */}
        <div
          className={
            isFullscreen
              ? 'flex-1 min-w-0 min-h-0 flex flex-col h-full'
              : `flex flex-col min-w-0 ${
                  portraitChatCollapsed ? 'flex-1 min-h-0' : 'shrink-0'
                } lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:p-5 lg:gap-4`
          }
        >
          {/* Video Player */}
          <div className={isFullscreen ? 'flex-1 min-w-0 min-h-0 flex' : 'shrink-0'}>
            <VideoStage
              movie={selectedMovie}
              isFullscreen={isFullscreen}
              onToggleFullscreen={handleToggleFullscreen}
              floatingMessages={isFullscreen && !chatDrawerOpen ? floatingMessages : []}
              showFloatingChat={showFloatingChat}
              onToggleFloatingChat={() => setShowFloatingChat((v) => !v)}
              onOpenChatDrawer={() => {
                setChatDrawerOpen((open) => !open);
                setUnreadWhileDrawerClosed(0);
              }}
              unreadCount={unreadWhileDrawerClosed}
              playTrigger={playTrigger}
            />
          </div>

          {!isFullscreen && (
            <>
              {/* Connection & Room Status Banners (compact on mobile; hide waiting banner when transfer active) */}
              {(phase === 'reconnecting' ||
                phase === 'connection_lost' ||
                (waitingForPeer && phase === 'connected' && !room.activeTransfer)) && (
                <div className="shrink-0 px-3 pt-2 lg:px-0 lg:pt-0 space-y-2">
                  {phase === 'reconnecting' && <StatusBanner kind="reconnecting" />}
                  {phase === 'connection_lost' && (
                    <StatusBanner
                      kind="connection_lost"
                      message={lastError ?? undefined}
                      onRetry={reconnect}
                    />
                  )}
                  {waitingForPeer && phase === 'connected' && !room.activeTransfer && (
                    <StatusBanner
                      kind="waiting_for_peer"
                      onRetry={() => setShareOpen(true)}
                      actionLabel="Share Invite"
                    />
                  )}
                </div>
              )}

              {/* Mobile Portrait Room Summary + Collapse Chat Bar (YouTube Live UX) */}
              <div className="shrink-0 flex lg:hidden items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-subtle)]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold tracking-wider text-[var(--text-primary)]">
                      Room {room.roomId}
                    </span>
                    {isHost && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                        <Crown className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>Host</span>
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {room.participants.length}{' '}
                    {room.participants.length === 1 ? 'participant' : 'participants'}
                  </p>
                </div>

                {!portraitChatCollapsed && !room.activeTransfer && (
                  <button
                    type="button"
                    onClick={() => setPortraitChatCollapsed(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                  >
                    <Film className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>{selectedMovie ? 'Movie' : 'Select MP4'}</span>
                  </button>
                )}

                {portraitChatCollapsed && (
                  <button
                    type="button"
                    onClick={() => setPortraitChatCollapsed(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>Show Chat</span>
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {/* Scrollable lower info area when chat is collapsed or transfer active on mobile, or always on desktop */}
              <div
                className={
                  portraitChatCollapsed
                    ? 'flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-3 lg:px-0 lg:py-0 lg:overflow-visible'
                    : room.activeTransfer
                      ? 'shrink-0 px-3 py-1.5 lg:px-0 lg:py-0'
                      : 'hidden lg:block'
                }
              >
                <MovieTransferPanel
                  participants={room.participants}
                  currentParticipantId={participantId}
                  selectedMovie={selectedMovie}
                  onSelectMovie={setSelectedMovie}
                  onPlayMovie={() => setPlayTrigger((n) => n + 1)}
                  compact={!portraitChatCollapsed && Boolean(room.activeTransfer)}
                />

                {portraitChatCollapsed && (
                  <div className="lg:hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                    <ParticipantsList
                      participants={room.participants}
                      currentParticipantId={participantId}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Desktop Right Sidebar (Normal View): Chat & Participants */}
        {!isFullscreen && (
          <aside
            aria-label="Room sidebar"
            className="hidden lg:flex lg:w-88 xl:w-96 shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] min-h-0"
          >
            <div className="flex border-b border-[var(--border-subtle)] px-2 pt-2 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setDesktopTab('chat')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-t-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  desktopTab === 'chat'
                    ? 'border-b-2 border-[var(--accent)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setDesktopTab('people')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-t-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  desktopTab === 'people'
                    ? 'border-b-2 border-[var(--accent)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span>People ({room.participants.length})</span>
              </button>
            </div>

            <div className="flex-1 min-h-0">
              {desktopTab === 'chat' ? (
                <ChatPanel
                  messages={room.messages}
                  currentParticipantId={participantId}
                  onSendMessage={sendMessage}
                />
              ) : (
                <div className="h-full overflow-y-auto p-4">
                  <ParticipantsList
                    participants={room.participants}
                    currentParticipantId={participantId}
                  />
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Mobile Portrait Live Chat underneath video (YouTube Live UX) */}
        {!portraitChatCollapsed && !isFullscreen && (
          <div className="flex-1 min-h-0 flex flex-col lg:hidden overflow-hidden pb-[env(safe-area-inset-bottom)]">
            <ChatPanel
              messages={room.messages}
              currentParticipantId={participantId}
              onSendMessage={sendMessage}
              onCollapse={() => setPortraitChatCollapsed(true)}
            />
          </div>
        )}

        {/* Fullscreen Side/Split Chat Panel (Desktop & Mobile) — resizes video without blur or overlay */}
        {isFullscreen && chatDrawerOpen && (
          <aside
            aria-label="Live chat panel"
            className="h-[44dvh] min-[520px]:h-full w-full min-[520px]:w-72 md:w-80 lg:w-96 shrink-0 border-t min-[520px]:border-t-0 min-[520px]:border-l border-[var(--border-strong)] bg-[var(--bg-surface)] flex flex-col min-h-0 overflow-hidden pb-[env(safe-area-inset-bottom)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5 shrink-0">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Room {room.roomId}
              </span>
              <button
                type="button"
                onClick={() => setChatDrawerOpen(false)}
                aria-label="Close chat panel"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <ChatPanel
                messages={room.messages}
                currentParticipantId={participantId}
                onSendMessage={sendMessage}
              />
            </div>
          </aside>
        )}
      </main>

      <ShareRoomDialog
        open={shareOpen}
        roomId={room.roomId}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
}
