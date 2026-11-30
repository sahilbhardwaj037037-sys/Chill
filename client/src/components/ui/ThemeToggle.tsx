import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface ThemeToggleProps {
  compact?: boolean;
}

export function ThemeToggle({ compact = false }: ThemeToggleProps) {
  const { preference, resolvedTheme, toggleTheme, setPreference } = useTheme();

  if (compact) {
    const nextLabel =
      resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={nextLabel}
        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
      >
        {resolvedTheme === 'dark' ? (
          <Sun className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Moon className="h-4 w-4" aria-hidden="true" />
        )}
        <span className="hidden sm:inline">
          {resolvedTheme === 'dark' ? 'Light' : 'Dark'}
        </span>
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label="Theme preference"
      className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5"
    >
      <button
        type="button"
        onClick={() => setPreference('system')}
        aria-pressed={preference === 'system'}
        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
          preference === 'system'
            ? 'bg-[var(--accent)] text-[var(--accent-text)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Auto</span>
      </button>
      <button
        type="button"
        onClick={() => setPreference('light')}
        aria-pressed={preference === 'light'}
        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
          preference === 'light'
            ? 'bg-[var(--accent)] text-[var(--accent-text)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Sun className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Light</span>
      </button>
      <button
        type="button"
        onClick={() => setPreference('dark')}
        aria-pressed={preference === 'dark'}
        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
          preference === 'dark'
            ? 'bg-[var(--accent)] text-[var(--accent-text)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Moon className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Dark</span>
      </button>
    </div>
  );
}
