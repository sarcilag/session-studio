'use client';

import { useEffect } from 'react';
import { Sparkles } from 'lucide-react';

interface AboutModalProps {
  open: boolean;
  onClose(): void;
}

/**
 * First-visit explainer. Any click anywhere (card or backdrop) or Escape closes it;
 * the About button in the top bar reopens it at any time.
 */
export function AboutModal({ open, onClose }: AboutModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      data-testid="about-modal"
      onClick={onClose}
      className="fixed inset-0 z-[80] flex cursor-pointer items-center justify-center p-4"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-fade"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-modal-title"
        aria-describedby="about-modal-description"
        className="glass-card relative z-10 w-full max-w-md cursor-pointer rounded-3xl p-6 text-left animate-rise sm:p-7"
      >
        <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-[0.66rem] font-semibold uppercase tracking-[0.16em] text-[#cfc8ff]">
          <Sparkles aria-hidden="true" className="h-3 w-3" />
          Independent demo
        </span>
        <h2 id="about-modal-title" className="mt-4 text-2xl font-semibold tracking-tight text-ink">
          Session Studio
        </h2>
        <p id="about-modal-description" className="mt-3 text-sm leading-relaxed text-slate-300">
          A self-service portal for training providers to plan, schedule and publish workshop
          sessions. Set seat capacity, avoid overlapping sessions on the same track, and preview the
          public schedule attendees see.
        </p>

        <ul className="mt-5 space-y-2 text-sm text-muted">
          <li className="flex gap-2.5">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
            <span>
              Two synthetic workspaces: Northstar Academy (data &amp; product) and Harbor Design Lab
              (design &amp; leadership).
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
            <span>
              Rules enforced server-side: draft → scheduled → live, capacity 1–500 seats, one live
              or scheduled session per track at a time.
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
            <span>
              Built from scratch with Next.js, React, TypeScript, Node.js (BFF + domain API),
              PostgreSQL and Zod. Synthetic data only; not affiliated with any employer.
            </span>
          </li>
        </ul>

        <p className="mt-6 text-xs text-faint">
          Click anywhere or press Esc to close. Reopen it anytime from the About button.
        </p>
      </div>
    </div>
  );
}
