import { AlertTriangle, Loader2, RefreshCw, Users, WifiOff } from 'lucide-react';

export type StatusKind =
  | 'connecting'
  | 'reconnecting'
  | 'connection_lost'
  | 'waiting_for_peer'
  | 'room_unavailable';

interface StatusBannerProps {
  kind: StatusKind;
  message?: string;
  onRetry?: () => void;
  actionLabel?: string;
}

export function StatusBanner({
  kind,
  message,
  onRetry,
  actionLabel = 'Retry connection',
}: StatusBannerProps) {
  const config: Record<
    StatusKind,
    {
      title: string;
      defaultMessage: string;
      tone: string;
      icon: typeof Loader2;
      spin?: boolean;
    }
  > = {
    connecting: {
      title: 'Connecting to room',
      defaultMessage: 'Establishing real-time connection…',
      tone: 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]',
      icon: Loader2,
      spin: true,
    },
    reconnecting: {
      title: 'Reconnecting',
      defaultMessage: 'Connection interrupted. Attempting to reconnect…',
      tone: 'border-amber-500/35 bg-amber-500/10 text-[var(--text-primary)]',
      icon: RefreshCw,
      spin: true,
    },
    connection_lost: {
      title: 'Connection lost',
      defaultMessage: 'Unable to reach the Chill server.',
      tone: 'border-red-500/40 bg-red-500/10 text-[var(--text-primary)]',
      icon: WifiOff,
    },
    waiting_for_peer: {
      title: 'Waiting for another participant',
      defaultMessage: 'Share your invite link or room code so a friend can join.',
      tone: 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]',
      icon: Users,
    },
    room_unavailable: {
      title: 'Room unavailable',
      defaultMessage: 'This room does not exist or has already ended.',
      tone: 'border-red-500/40 bg-red-500/10 text-[var(--text-primary)]',
      icon: AlertTriangle,
    },
  };

  const current = config[kind];
  const Icon = current.icon;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${current.tone}`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <Icon
          className={`h-4 w-4 shrink-0 text-[var(--accent)] ${
            current.spin ? 'animate-spin' : ''
          }`}
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="font-semibold leading-tight">{current.title}</p>
          <p className="text-xs text-[var(--text-secondary)] truncate">
            {message ?? current.defaultMessage}
          </p>
        </div>
      </div>

      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{actionLabel}</span>
        </button>
      )}
    </div>
  );
}
