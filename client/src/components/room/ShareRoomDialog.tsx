import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, X } from 'lucide-react';

interface ShareRoomDialogProps {
  open: boolean;
  roomId: string;
  onClose: () => void;
}

export function ShareRoomDialog({ open, roomId, onClose }: ShareRoomDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  const inviteLink = `${window.location.origin}/join/${roomId}`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    onClose();
  };

  const handleCopy = async (value: string, kind: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="share-dialog-title"
      onClose={handleClose}
      onClick={(e) => {
        // Light dismiss when clicking backdrop outside dialog box
        const rect = e.currentTarget.getBoundingClientRect();
        const outside =
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom;
        if (outside) handleClose();
      }}
      className="m-auto w-[min(92vw,26rem)] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 text-[var(--text-primary)] shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 id="share-dialog-title" className="text-lg font-bold">
            Invite friends to Chill
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Anyone with this room code or link can join your private watch party.
          </p>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close invite dialog"
          className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-5 space-y-3">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Room Code
          </span>
          <div className="mt-1 flex items-center justify-between gap-2">
            <code className="text-base font-bold tracking-widest">{roomId}</code>
            <button
              type="button"
              onClick={() => handleCopy(roomId, 'code')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              {copied === 'code' ? (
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
              className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              {copied === 'link' ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy Link</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      <div className="mt-5 flex justify-end">
        <button
          type="button"
          onClick={handleClose}
          autoFocus
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
        >
          Done
        </button>
      </div>
    </dialog>
  );
}
