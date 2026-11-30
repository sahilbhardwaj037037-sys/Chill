import { Crown, Users } from 'lucide-react';
import type { Participant } from '../../../../shared/types/room';

interface ParticipantsListProps {
  participants: Participant[];
  currentParticipantId: string | null;
}

export function ParticipantsList({
  participants,
  currentParticipantId,
}: ParticipantsListProps) {
  return (
    <section aria-label="Participants" className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Participants ({participants.length})</span>
        </h2>
      </div>

      <ul className="space-y-1.5">
        {participants.map((p) => {
          const isYou = p.id === currentParticipantId;
          return (
            <li
              key={p.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                  aria-hidden="true"
                />
                <span className="truncate font-medium text-[var(--text-primary)]">
                  {p.name}
                </span>
                {isYou && (
                  <span className="shrink-0 rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                    You
                  </span>
                )}
              </div>

              {p.isHost && (
                <span className="shrink-0 inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                  <Crown className="h-3 w-3" aria-hidden="true" />
                  <span>Host</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
