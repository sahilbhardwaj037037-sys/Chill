import { ArrowRight, Film, Lock, MessageSquare, Plus, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/ui/BrandLogo';
import { ThemeToggle } from '../components/ui/ThemeToggle';

export function HomePage() {
  return (
    <div
      className="min-h-dvh flex flex-col"
      style={{ backgroundImage: 'var(--hero-gradient)' }}
    >
      <header className="w-full border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <BrandLogo size="md" />
          <ThemeToggle />
        </div>
      </header>

      <main className="flex-1 flex flex-col justify-center mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
        <section className="max-w-2xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] mb-6">
            <Lock className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Free &amp; private watch rooms for friends</span>
          </div>

          <h1 className="text-4xl font-extrabold tracking-tight text-[var(--text-primary)] sm:text-5xl lg:text-6xl leading-[1.08]">
            Movie night,{' '}
            <span className="text-[var(--accent)]">together.</span>
          </h1>

          <p className="mt-5 text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed max-w-xl">
            Create a private room, invite your friends with a link, and watch a local MP4
            side by side with live chat. No accounts, no ads, no public feeds.
          </p>

          <div className="mt-8 flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5">
            <Link
              to="/create"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3.5 text-sm font-semibold text-[var(--accent-text)] shadow-[0_6px_24px_var(--accent-glow)] transition-all hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create Room</span>
            </Link>

            <Link
              to="/join"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 py-3.5 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
            >
              <span>Join Room</span>
              <ArrowRight className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
            </Link>
          </div>
        </section>

        <section
          aria-label="How Chill works"
          className="mt-14 grid gap-4 sm:grid-cols-3"
        >
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <Users className="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Private by default
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              Only people with your room code or invite link can enter.
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <Film className="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Your local MP4
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              Movies stay on your device—never uploaded to our servers.
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Real-time chat
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              React together with a distraction-free chat built for desktop and mobile.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)] py-4 text-center text-xs text-[var(--text-muted)]">
        Chill — Private watch parties without the clutter.
      </footer>
    </div>
  );
}
