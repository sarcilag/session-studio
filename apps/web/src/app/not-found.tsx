import Link from 'next/link';
import { Compass } from 'lucide-react';
import { buttonStyles } from '@/components/ui/Button';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="glass-card w-full max-w-md rounded-3xl p-8 text-center">
        <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-white/[0.04] text-accent">
          <Compass aria-hidden="true" className="h-5 w-5" />
        </span>
        <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-accent">
          404
        </p>
        <h1 className="mt-2 text-2xl font-semibold text-ink">This page wandered off</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          The page you are looking for does not exist or may have been moved.
        </p>
        <Link href="/" className={buttonStyles('primary', 'md', 'mt-6')}>
          Back to overview
        </Link>
      </div>
    </div>
  );
}
