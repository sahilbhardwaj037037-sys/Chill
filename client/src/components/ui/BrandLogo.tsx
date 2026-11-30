import { Link } from 'react-router-dom';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  asLink?: boolean;
}

export function BrandLogo({ size = 'md', asLink = true }: BrandLogoProps) {
  const iconSize = size === 'sm' ? 'h-7 w-7' : size === 'lg' ? 'h-10 w-10' : 'h-8 w-8';
  const textSize =
    size === 'sm' ? 'text-lg' : size === 'lg' ? 'text-2xl' : 'text-xl';

  const content = (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span
        className={`${iconSize} relative inline-flex items-center justify-center rounded-lg bg-[var(--accent)] text-white shadow-[0_0_20px_var(--accent-glow)]`}
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-[58%] w-[58%] fill-current"
          aria-hidden="true"
        >
          <path d="M7.5 5.6C7.5 4.82 8.36 4.35 9.02 4.77L19.1 11.17C19.71 11.56 19.71 12.44 19.1 12.83L9.02 19.23C8.36 19.65 7.5 19.18 7.5 18.4V5.6Z" />
        </svg>
      </span>
      <span
        className={`${textSize} font-bold tracking-tight text-[var(--text-primary)]`}
      >
        Chill
      </span>
    </span>
  );

  if (!asLink) return content;

  return (
    <Link
      to="/"
      className="inline-flex items-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent)]"
      aria-label="Chill home"
    >
      {content}
    </Link>
  );
}
