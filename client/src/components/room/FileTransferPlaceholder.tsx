import { useRef, useState, type ChangeEvent } from 'react';
import { FileVideo, HardDrive, Lock, Radio } from 'lucide-react';
import { STAGE_1_PEER_NOTICE } from '../../services/webrtc/types';

export interface SelectedMovie {
  file: File;
  objectUrl: string;
  name: string;
  sizeBytes: number;
}

interface FileTransferPlaceholderProps {
  isHost: boolean;
  selectedMovie: SelectedMovie | null;
  onSelectMovie: (movie: SelectedMovie) => void;
  compact?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function FileTransferPlaceholder({
  isHost,
  selectedMovie,
  onSelectMovie,
  compact = false,
}: FileTransferPlaceholderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isMp4 =
      file.type === 'video/mp4' || file.name.toLowerCase().endsWith('.mp4');

    if (!isMp4) {
      setFileError('Only MP4 (.mp4) video files are supported.');
      return;
    }

    setFileError(null);
    const objectUrl = URL.createObjectURL(file);
    onSelectMovie({
      file,
      objectUrl,
      name: file.name,
      sizeBytes: file.size,
    });
  };

  return (
    <div
      className={`rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] ${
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
                ? `${formatBytes(selectedMovie.sizeBytes)} • Local device preview`
                : 'Select an MP4 from your device to preview in the player'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] cursor-pointer"
        >
          <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{selectedMovie ? 'Change MP4' : 'Select MP4'}</span>
        </button>
      </div>

      {fileError && (
        <p role="alert" className="mt-2.5 text-xs font-medium text-red-500">
          {fileError}
        </p>
      )}

      {/* Clearly labelled Stage 2 unavailable functionality */}
      <div className="mt-3.5 flex flex-col gap-2 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <Radio className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>P2P File Transfer &amp; Synced Playback</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            <Lock className="h-3 w-3" aria-hidden="true" />
            <span>Stage 2 — Unavailable</span>
          </span>
        </div>

        <p className="text-[var(--text-secondary)] leading-relaxed">
          {STAGE_1_PEER_NOTICE}
        </p>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-muted)] opacity-60 cursor-not-allowed"
          >
            {isHost ? 'Send MP4 via WebRTC (Stage 2)' : 'Receive MP4 from Host (Stage 2)'}
          </button>
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-muted)] opacity-60 cursor-not-allowed"
          >
            Host Playback Sync (Stage 2)
          </button>
        </div>
      </div>
    </div>
  );
}
