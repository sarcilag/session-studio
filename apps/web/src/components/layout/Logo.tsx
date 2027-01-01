import Link from 'next/link';
import { cx } from '@/lib/cx';

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <Link
      href="/"
      aria-label="Campaign Studio — Overview"
      className={cx('group inline-flex items-center gap-2.5', className)}
    >
      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[0.7rem] bg-gradient-to-br from-[#8b7bff] via-[#6c5ce7] to-[#2dd4bf] shadow-[0_8px_24px_-8px_rgba(139,123,255,0.85)] transition-transform duration-200 group-hover:scale-[1.04]">
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5 text-white"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 12h4l2.2-5.5 4.2 11L16 12h5" />
        </svg>
      </span>
      {!compact ? (
        <span className="leading-tight">
          <span className="block text-[0.95rem] font-semibold tracking-tight text-ink">
            Campaign Studio
          </span>
          <span className="block text-[0.66rem] font-medium uppercase tracking-[0.18em] text-faint">
            Merchant portal
          </span>
        </span>
      ) : null}
    </Link>
  );
}
