import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Loader2, LogIn } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { RoomSummary } from '../../../shared/types/room';
import { BrandLogo } from '../components/ui/BrandLogo';
import { StatusBanner } from '../components/ui/StatusBanner';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { useSocket } from '../context/SocketContext';

function extractRoomCode(input: string): string {
  const trimmed = input.trim();
  // Support pasting a full invite URL such as https://.../join/ABCD2345 or /room/ABCD2345
  const match = trimmed.match(/(?:join|room)\/([A-Za-z0-9]+)/i);
  if (match?.[1]) {
    return match[1].toUpperCase();
  }
  return trimmed.toUpperCase();
}

export function JoinRoomPage() {
  const navigate = useNavigate();
  const { roomId: paramRoomId } = useParams<{ roomId?: string }>();
  const [searchParams] = useSearchParams();
  const { joinRoom, phase, lastError } = useSocket();

  const initialCode = extractRoomCode(
    paramRoomId ?? searchParams.get('code') ?? '',
  );

  const [roomInput, setRoomInput] = useState(initialCode);
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [roomUnavailable, setRoomUnavailable] = useState(false);
  const [roomSummary, setRoomSummary] = useState<RoomSummary | null>(null);
  const [checkingRoom, setCheckingRoom] = useState(false);

  const normalizedCode = extractRoomCode(roomInput);

  // Pre-verify room when arriving via invite link
  useEffect(() => {
    if (!paramRoomId) return;
    let cancelled = false;

    const checkRoom = async () => {
      setCheckingRoom(true);
      setRoomUnavailable(false);
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(paramRoomId)}`);
        if (res.status === 404) {
          if (!cancelled) {
            setRoomUnavailable(true);
            setRoomSummary(null);
          }
          return;
        }
        if (!res.ok) {
          if (!cancelled) {
            setError('Unable to reach the Chill server.');
          }
          return;
        }
        const data = (await res.json()) as { ok: boolean; room?: RoomSummary };
        if (!cancelled && data.ok && data.room) {
          setRoomSummary(data.room);
        }
      } catch {
        // Network error will be surfaced on join attempt
      } finally {
        if (!cancelled) setCheckingRoom(false);
      }
    };

    checkRoom();
    return () => {
      cancelled = true;
    };
  }, [paramRoomId]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const code = extractRoomCode(roomInput);
    const trimmedName = name.trim();

    if (!code) {
      setError('Please enter a room code or invite link.');
      return;
    }
    if (!trimmedName) {
      setError('Please enter your display name.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setRoomUnavailable(false);

    const res = await joinRoom(code, trimmedName);
    setSubmitting(false);

    if (!res.ok || !res.room) {
      if (res.errorCode === 'ROOM_NOT_FOUND') {
        setRoomUnavailable(true);
      }
      setError(res.error ?? 'Could not join room.');
      return;
    }

    navigate(`/room/${res.room.roomId}`);
  };

  return (
    <div
      className="min-h-dvh flex flex-col"
      style={{ backgroundImage: 'var(--hero-gradient)' }}
    >
      <header className="w-full border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5 sm:px-6">
          <BrandLogo size="md" />
          <ThemeToggle compact />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] mb-5"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Home</span>
          </Link>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-7 shadow-xl">
            <div className="flex items-center gap-2.5 mb-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <LogIn className="h-4 w-4" aria-hidden="true" />
              </span>
              <h1 className="text-xl font-bold text-[var(--text-primary)]">
                Join a watch room
              </h1>
            </div>
            <p className="text-sm text-[var(--text-secondary)] mb-5">
              Enter the room code or paste an invite link from your friend.
            </p>

            {checkingRoom && (
              <div className="mb-4">
                <StatusBanner
                  kind="connecting"
                  message="Checking room availability…"
                />
              </div>
            )}

            {roomUnavailable && (
              <div className="mb-4">
                <StatusBanner
                  kind="room_unavailable"
                  message={`Room "${normalizedCode}" was not found or has ended.`}
                />
              </div>
            )}

            {phase === 'connecting' && !checkingRoom && (
              <div className="mb-4">
                <StatusBanner kind="connecting" />
              </div>
            )}

            {phase === 'connection_lost' && (
              <div className="mb-4">
                <StatusBanner
                  kind="connection_lost"
                  message={lastError ?? undefined}
                />
              </div>
            )}

            {roomSummary && !roomUnavailable && (
              <div className="mb-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                Joining <strong className="text-[var(--text-primary)]">{roomSummary.hostName}</strong>
                &apos;s room ({roomSummary.participantCount}{' '}
                {roomSummary.participantCount === 1 ? 'person' : 'people'} inside)
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="room-code"
                  className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5"
                >
                  Room code or invite link
                </label>
                <input
                  id="room-code"
                  type="text"
                  required
                  value={roomInput}
                  onChange={(e) => {
                    setRoomInput(e.target.value);
                    setRoomUnavailable(false);
                    setError(null);
                  }}
                  placeholder="e.g. ABCD2345 or invite URL"
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm font-mono tracking-wider text-[var(--text-primary)] placeholder:font-sans placeholder:tracking-normal placeholder:text-[var(--text-muted)]"
                />
              </div>

              <div>
                <label
                  htmlFor="guest-name"
                  className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5"
                >
                  Your display name
                </label>
                <input
                  id="guest-name"
                  type="text"
                  required
                  maxLength={32}
                  autoComplete="nickname"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Sam"
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>

              {error && !roomUnavailable && (
                <p role="alert" className="text-xs font-medium text-red-500">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-[var(--accent-text)] shadow-[0_4px_18px_var(--accent-glow)] transition-all hover:bg-[var(--accent-hover)] disabled:opacity-60 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Joining room…</span>
                  </>
                ) : (
                  <>
                    <span>Join Watch Room</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
