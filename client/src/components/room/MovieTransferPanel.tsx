import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileVideo,
  HardDrive,
  Loader2,
  Play,
  Send,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { Participant } from '../../../../shared/types/room';
import {
  useMovieTransfer,
  type SelectedMovie,
} from '../../hooks/useMovieTransfer';

interface MovieTransferPanelProps {
  participants: Participant[];
  currentParticipantId: string | null;
  selectedMovie: SelectedMovie | null;
  onSelectMovie: (movie: SelectedMovie | null) => void;
  onPlayMovie?: () => void;
  compact?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bytesPerSecond: number): string {
  if (bytesPerSecond <= 0) return '—';
  if (bytesPerSecond < 1024 * 1024) {
    return `${(bytesPerSecond / 1024).toFixed(0)} KB/s`;
  }
  return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'Calculating…';
  if (seconds < 60) return `${seconds}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs}s left`;
}

export function MovieTransferPanel({
  participants,
  currentParticipantId,
  selectedMovie,
  onSelectMovie,
  onPlayMovie,
  compact = false,
}: MovieTransferPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [chosenReceiverId, setChosenReceiverId] = useState<string>('');

  const {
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
  } = useMovieTransfer(selectedMovie, onSelectMovie);

  const otherParticipants = participants.filter(
    (p) => p.id !== currentParticipantId,
  );
  const effectiveReceiverId =
    otherParticipants.some((p) => p.id === chosenReceiverId)
      ? chosenReceiverId
      : (otherParticipants[0]?.id ?? '');

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const hasMp4Ext = file.name.toLowerCase().endsWith('.mp4');
    const hasMp4Mime = file.type === 'video/mp4';
    if (!hasMp4Ext || (file.type && !hasMp4Mime)) {
      setFileError('Only valid MP4 (.mp4, video/mp4) files are supported.');
      return;
    }

    setFileError(null);
    const objectUrl = URL.createObjectURL(file);
    onSelectMovie({
      file,
      objectUrl,
      name: file.name,
      sizeBytes: file.size,
      source: 'local',
    });
  };

  const handleClearLocalSelection = () => {
    setFileError(null);
    onSelectMovie(null);
  };

  const isSender = activeTransfer?.senderId === currentParticipantId;
  const isReceiver = activeTransfer?.receiverId === currentParticipantId;
  const isTransferActive = Boolean(
    activeTransfer &&
      (activeTransfer.status === 'requested' ||
        activeTransfer.status === 'accepted' ||
        activeTransfer.status === 'transferring' ||
        activeTransfer.status === 'verifying'),
  );

  // Sender and room progress use receiver-confirmed bytes; receiver uses local written bytes
  const displayedBytes =
    activeTransfer && isReceiver
      ? Math.max(receiverWrittenBytes, activeTransfer.bytesTransferred)
      : (activeTransfer?.bytesTransferred ?? 0);

  // Never show 100% until transfer is actually completed & OPFS-finalized
  const rawPct = activeTransfer
    ? Math.round(
        (displayedBytes / Math.max(1, activeTransfer.metadata.fileSizeBytes)) * 100,
      )
    : 0;
  const progressPct =
    activeTransfer?.status === 'completed' ? 100 : Math.min(99, rawPct);

  const mobileStatusText = activeTransfer
    ? activeTransfer.status === 'requested'
      ? isReceiver
        ? `Incoming from ${activeTransfer.senderName}`
        : `Waiting for ${activeTransfer.receiverName}…`
      : activeTransfer.status === 'accepted' || activeTransfer.status === 'transferring'
        ? isSender
          ? `Sharing video… ${progressPct}%`
          : isReceiver
            ? `Receiving video… ${progressPct}%`
            : `Transferring… ${progressPct}%`
        : activeTransfer.status === 'verifying'
          ? 'Preparing video…'
          : activeTransfer.status === 'completed'
            ? 'Verified & Ready'
            : activeTransfer.status === 'rejected'
              ? (activeTransfer.reason ?? 'Transfer declined')
              : activeTransfer.status === 'cancelled'
                ? (activeTransfer.reason ?? 'Transfer cancelled')
                : (activeTransfer.reason ?? 'Transfer failed')
    : '';

  return (
    <>
      {/* Compact Mobile Transfer Bar (< lg) */}
      {compact && activeTransfer && (
        <div className="lg:hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {activeTransfer.metadata.fileName}
              </p>
              <p
                className={`truncate text-[11px] ${
                  activeTransfer.status === 'completed'
                    ? 'text-emerald-500 font-medium'
                    : activeTransfer.status === 'failed' || activeTransfer.status === 'rejected'
                      ? 'text-red-500'
                      : 'text-[var(--text-secondary)]'
                }`}
              >
                {mobileStatusText}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isReceiver && activeTransfer.status === 'requested' && (
                <>
                  <button
                    type="button"
                    disabled={!opfsCapability.supported}
                    onClick={() => void acceptIncomingTransfer(activeTransfer)}
                    className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => void rejectIncomingTransfer(activeTransfer)}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] cursor-pointer"
                  >
                    Reject
                  </button>
                </>
              )}

              {(isSender || isReceiver) && isTransferActive && (
                <button
                  type="button"
                  onClick={() => void cancelActiveTransfer(activeTransfer.transferId)}
                  aria-label="Cancel transfer"
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] font-semibold text-red-500 cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              )}

              {activeTransfer.status === 'completed' && selectedMovie && onPlayMovie && (
                <button
                  type="button"
                  onClick={onPlayMovie}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-text)] cursor-pointer"
                >
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span>Play</span>
                </button>
              )}

              {(isSender || isReceiver) && !isTransferActive && (
                <button
                  type="button"
                  onClick={() => void dismissFinishedTransfer(activeTransfer.transferId)}
                  aria-label="Dismiss transfer"
                  className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {(activeTransfer.status === 'accepted' ||
            activeTransfer.status === 'transferring' ||
            activeTransfer.status === 'verifying') && (
            <div
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Movie transfer progress"
              className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]"
            >
              <div
                className="h-full bg-[var(--accent)] transition-all duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}

          {isReceiver &&
            activeTransfer.status === 'requested' &&
            !opfsCapability.supported && (
              <p role="alert" className="text-[11px] text-amber-500">
                {opfsCapability.reason}
              </p>
            )}

          {localError && (
            <p role="alert" className="text-[11px] font-medium text-red-500">
              {localError}
            </p>
          )}
        </div>
      )}

      {/* Full Panel (Desktop always, Mobile when expanded via Select MP4) */}
      <div
        className={`${compact ? 'hidden lg:block' : 'block'} rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-3.5 ${
          compact ? 'p-3.5' : 'p-4 sm:p-5'
        }`}
      >
      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,.mp4"
        onChange={handleFileChange}
        className="sr-only"
        aria-label="Select local MP4 movie"
      />

      {/* Local / Received Movie Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <FileVideo className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {selectedMovie ? selectedMovie.name : 'No MP4 selected yet'}
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              {selectedMovie
                ? selectedMovie.source === 'received_opfs'
                  ? `${formatBytes(selectedMovie.sizeBytes)} • Saved in browser storage — Ready to watch`
                  : `${formatBytes(selectedMovie.sizeBytes)} • Local file (stays on your device until sent)`
                : 'Select an MP4 from your device to watch or send P2P'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedMovie && !isTransferActive && (
            <>
              {selectedMovie.source === 'received_opfs' &&
                selectedMovie.transferId && (
                  <button
                    type="button"
                    onClick={() => void deleteSavedMovie(selectedMovie.transferId!)}
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-red-500 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Delete Copy</span>
                  </button>
                )}
              {selectedMovie.source === 'local' && (
                <button
                  type="button"
                  onClick={handleClearLocalSelection}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              )}
            </>
          )}

          {!isTransferActive && (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{selectedMovie ? 'Change MP4' : 'Select MP4'}</span>
            </button>
          )}
        </div>
      </div>

      {fileError && (
        <p role="alert" className="text-xs font-medium text-red-500">
          {fileError}
        </p>
      )}

      {/* Sender Initiate P2P Transfer Controls */}
      {selectedMovie?.source === 'local' &&
        !activeTransfer &&
        otherParticipants.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <label
                htmlFor="transfer-receiver-select"
                className="text-xs font-medium text-[var(--text-secondary)]"
              >
                Send to:
              </label>
              {otherParticipants.length === 1 ? (
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {otherParticipants[0].name}
                </span>
              ) : (
                <select
                  id="transfer-receiver-select"
                  value={effectiveReceiverId}
                  onChange={(e) => setChosenReceiverId(e.target.value)}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)]"
                >
                  {otherParticipants.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="button"
              disabled={!effectiveReceiverId}
              onClick={() =>
                void initiateTransfer(effectiveReceiverId, selectedMovie.file)
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Send MP4 via WebRTC</span>
            </button>
          </div>
        )}

      {/* Active / Recent Transfer State */}
      {activeTransfer && (
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3.5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                {isReceiver
                  ? `Incoming from ${activeTransfer.senderName}: ${activeTransfer.metadata.fileName}`
                  : isSender
                    ? `Sending to ${activeTransfer.receiverName}: ${activeTransfer.metadata.fileName}`
                    : `${activeTransfer.senderName} → ${activeTransfer.receiverName}: ${activeTransfer.metadata.fileName}`}
              </p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {formatBytes(activeTransfer.metadata.fileSizeBytes)} •{' '}
                {activeTransfer.status === 'requested' && 'Waiting for receiver approval'}
                {activeTransfer.status === 'accepted' && 'Connecting peer-to-peer…'}
                {activeTransfer.status === 'transferring' && (
                  <>
                    <span className="lg:hidden">
                      {isSender ? `Sharing video… ${progressPct}%` : isReceiver ? `Receiving video… ${progressPct}%` : `${progressPct}%`}
                    </span>
                    <span className="hidden lg:inline">
                      {`${progressPct}% • ${formatSpeed(metrics.bytesPerSecond)} • ${formatEta(metrics.etaSeconds)}`}
                    </span>
                  </>
                )}
                {activeTransfer.status === 'verifying' && 'Verifying file integrity…'}
                {activeTransfer.status === 'completed' && 'Transfer complete & verified'}
                {activeTransfer.status === 'rejected' &&
                  (activeTransfer.reason ?? 'Transfer declined')}
                {activeTransfer.status === 'cancelled' &&
                  (activeTransfer.reason ?? 'Transfer cancelled')}
                {activeTransfer.status === 'failed' &&
                  (activeTransfer.reason ?? 'Transfer failed')}
              </p>
            </div>

            {/* Action buttons */}
            <div className="flex items-center gap-2 shrink-0">
              {isReceiver && activeTransfer.status === 'requested' && (
                <>
                  <button
                    type="button"
                    disabled={!opfsCapability.supported}
                    onClick={() => void acceptIncomingTransfer(activeTransfer)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void rejectIncomingTransfer(activeTransfer)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reject</span>
                  </button>
                </>
              )}

              {(isSender || isReceiver) && isTransferActive && (
                <button
                  type="button"
                  onClick={() => void cancelActiveTransfer(activeTransfer.transferId)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-500 hover:bg-red-500/20 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              )}

              {(isSender || isReceiver) && !isTransferActive && (
                <button
                  type="button"
                  onClick={() => void dismissFinishedTransfer(activeTransfer.transferId)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>

          {/* Receiver OPFS Compatibility Warning */}
          {isReceiver &&
            activeTransfer.status === 'requested' &&
            !opfsCapability.supported && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-[var(--text-primary)]"
              >
                <AlertTriangle
                  className="h-4 w-4 shrink-0 text-amber-500 mt-0.5"
                  aria-hidden="true"
                />
                <span>{opfsCapability.reason}</span>
              </div>
            )}

          {/* Progress Bar */}
          {(activeTransfer.status === 'transferring' ||
            activeTransfer.status === 'verifying' ||
            activeTransfer.status === 'accepted' ||
            activeTransfer.status === 'completed') && (
            <div className="space-y-1">
              <div
                role="progressbar"
                aria-valuenow={progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Movie transfer progress"
                className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]"
              >
                <div
                  className={`h-full transition-all duration-150 ${
                    activeTransfer.status === 'completed'
                      ? 'bg-emerald-500'
                      : 'bg-[var(--accent)]'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>
                  {formatBytes(displayedBytes)} /{' '}
                  {formatBytes(activeTransfer.metadata.fileSizeBytes)}
                  {isSender &&
                    activeTransfer.status === 'transferring' &&
                    senderQueuedBytes > displayedBytes && (
                      <span className="ml-1.5 text-[10px]">
                        ({formatBytes(senderQueuedBytes)} queued)
                      </span>
                    )}
                </span>
                {activeTransfer.status === 'verifying' && (
                  <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    <span className="lg:hidden">Preparing video…</span>
                    <span className="hidden lg:inline">Verifying CRC32</span>
                  </span>
                )}
                {activeTransfer.status === 'completed' && (
                  <span className="inline-flex items-center gap-1 text-emerald-500 font-semibold">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Verified &amp; Ready</span>
                  </span>
                )}
              </div>
            </div>
          )}

          {localError && (
            <p role="alert" className="text-xs font-medium text-red-500">
              {localError}
            </p>
          )}
        </div>
      )}

      {/* Stage 2B sync notice (desktop only) */}
      <p className="hidden lg:block text-[11px] text-[var(--text-muted)]">
        Direct P2P WebRTC DataChannel transfer (server never stores your movie).
        Synchronized play/pause/seek will be added in Stage 2B.
      </p>
      </div>
    </>
  );
}
