import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, Crown, MessageSquare, Send } from 'lucide-react';
import type { ChatMessage } from '../../../../shared/types/room';

interface ChatPanelProps {
  messages: ChatMessage[];
  currentParticipantId: string | null;
  onSendMessage: (text: string) => Promise<{ ok: boolean; error?: string }>;
  onCollapse?: () => void;
  onInputFocus?: () => void;
  onInputBlur?: () => void;
  title?: string;
  mobileTheater?: boolean;
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ChatPanel({
  messages,
  currentParticipantId,
  onSendMessage,
  onCollapse,
  onInputFocus,
  onInputBlur,
  title = 'Live Chat',
  mobileTheater = false,
}: ChatPanelProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;

    setSending(true);
    setError(null);
    const res = await onSendMessage(text);
    setSending(false);

    if (!res.ok) {
      setError(res.error ?? 'Could not send message.');
      return;
    }

    setDraft('');
  };

  return (
    <section
      aria-label={title}
      className="flex h-full min-h-0 flex-col bg-[var(--bg-surface)]"
    >
      <div className="chat-heading flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2 lg:px-4 lg:py-3 shrink-0">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h2>
        </div>

        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Collapse chat"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span>Hide</span>
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div
        ref={listRef}
        className="chat-messages flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 py-2.5 lg:px-4 lg:py-3 space-y-2.5 lg:space-y-3"
      >
        {messages.length === 0 ? (
          <div className="flex h-full min-h-0 flex-col items-center justify-center text-center px-4 py-4">
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              No messages yet.
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Say hello to your watch party.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isSelf = msg.senderId === currentParticipantId;
            return (
              <div key={msg.id} className="text-sm leading-snug">
                <div className="flex items-baseline gap-1.5 flex-wrap">
                  <span
                    className={`text-xs font-semibold ${
                      isSelf ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {msg.senderName}
                  </span>
                  {msg.isHost && (
                    <span
                      title="Room Host"
                      className="inline-flex items-center gap-0.5 rounded bg-[var(--accent-soft)] px-1 py-0.2 text-[10px] font-semibold text-[var(--accent)]"
                    >
                      <Crown className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>Host</span>
                    </span>
                  )}
                  <span className="text-[10px] text-[var(--text-muted)]">
                    {formatTime(msg.timestamp)}
                  </span>
                </div>
                <p className="mt-0.5 break-words text-[13px] text-[var(--text-secondary)]">
                  {msg.text}
                </p>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="chat-composer border-t border-[var(--border-subtle)] p-2.5 sm:p-3 shrink-0 bg-[var(--bg-surface)]"
      >
        {error && (
          <p role="alert" className="mb-1.5 text-[11px] text-red-500">
            {error}
          </p>
        )}
        <div className="chat-composer-row flex items-center gap-2">
          <label htmlFor="chat-input" className="visually-hidden">
            Chat message
          </label>
          <input
            id="chat-input"
            type="text"
            autoComplete={mobileTheater ? 'off' : undefined}
            enterKeyHint={mobileTheater ? 'send' : undefined}
            maxLength={500}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={onInputFocus}
            onBlur={onInputBlur}
            placeholder="Send a message…"
            className="flex-1 min-w-0 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            aria-label="Send message"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </section>
  );
}
