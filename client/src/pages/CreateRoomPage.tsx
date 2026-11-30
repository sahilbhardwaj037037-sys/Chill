import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, Crown, Loader2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandLogo } from '../components/ui/BrandLogo';
import { StatusBanner } from '../components/ui/StatusBanner';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { useSocket } from '../context/SocketContext';

export function CreateRoomPage() {
  const navigate = useNavigate();
  const { createRoom, phase, lastError } = useSocket();

  const [hostName, setHostName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdRoomId, setCreatedRoomId] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'code' | 'link' | null>(null);

  const inviteLink = createdRoomId
    ? `${window.location.origin}/join/${createdRoomId}`
    : '';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = hostName.trim();
    if (!trimmed) {
      setError('Please enter your display name.');
      return;
    }

    setSubmitting(true);
    setError(null);
    const res = await createRoom(trimmed);
    setSubmitting(false);

    if (!res.ok || !res.room) {
      setError(res.error ?? 'Could not create room.');
      return;
    }

    setCreatedRoomId(res.room.roomId);
  };

  const handleCopy = async (value: string, field: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Clipboard fallback ignored
    }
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
            {!createdRoomId ? (
              <>
                <div className="flex items-center gap-2.5 mb-2">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                    <Crown className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h1 className="text-xl font-bold text-[var(--text-primary)]">
                    Create a private room
                  </h1>
                </div>
                <p className="text-sm text-[var(--text-secondary)] mb-6">
                  You&apos;ll start as the room host and get a private invite link to share.
                </p>

                {phase === 'connecting' && (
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

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="host-name"
                      className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5"
                    >
                      Your display name
                    </label>
                    <input
                      id="host-name"
                      type="text"
                      required
                      maxLength={32}
                      autoComplete="nickname"
                      value={hostName}
                      onChange={(e) => setHostName(e.target.value)}
                      placeholder="e.g. Alex"
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  {error && (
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
                        <span>Creating room…</span>
                      </>
                    ) : (
                      <>
                        <span>Generate Room &amp; Invite Link</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </>
                    )}
                  </button>
                </form>
              </>
            ) : (
              <div className="space-y-5">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] mb-2">
                    <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Host Ready</span>
                  </span>
                  <h1 className="text-xl font-bold text-[var(--text-primary)]">
                    Your room is ready
                  </h1>
                  <p className="text-sm text-[var(--text-secondary)] mt-1">
                    Share the code or invite link below with your friends.
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Room Code
                    </span>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <code className="text-lg font-bold tracking-widest text-[var(--text-primary)]">
                        {createdRoomId}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(createdRoomId, 'code')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        {copiedField === 'code' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Private Invite Link
                    </span>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-[var(--text-secondary)]">
                        {inviteLink}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(inviteLink, 'link')}
                        className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        {copiedField === 'link' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => navigate(`/room/${createdRoomId}`)}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-[var(--accent-text)] shadow-[0_4px_18px_var(--accent-glow)] transition-all hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  <span>Enter Watch Room</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
