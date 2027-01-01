'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CalendarClock, Eye, Sparkles, Store, Tag } from 'lucide-react';
import type { SessionView, PublicScheduleResponse } from '@mcp/shared';
import { buttonStyles } from '@/components/ui/Button';
import { EmptyState, ProblemBanner, Skeleton } from '@/components/ui/States';
import { apiFetch, isAbortError, type ApiClientError } from '@/lib/api';
import { cx } from '@/lib/cx';
import { daysLeft, formatCountdown, formatDate, formatSeatsBadge } from '@/lib/format';
import { useApp } from '@/providers/AppProvider';

function ScheduleCard({ session, nowMs }: { session: SessionView; nowMs: number }) {
  const remaining = daysLeft(session.endsAt, nowMs);
  const badge = formatSeatsBadge(session.capacity);
  return (
    <article
      className="glass-card group relative flex flex-col overflow-hidden rounded-3xl p-6 transition-all duration-300 hover:-translate-y-1 hover:border-white/20"
      aria-label={`${session.title} — ${badge}`}
    >
      <div
        className="pointer-events-none absolute -right-14 -top-16 h-44 w-44 rounded-full opacity-30 blur-3xl transition-opacity duration-300 group-hover:opacity-45"
        style={{ backgroundColor: session.trackInfo.accent }}
        aria-hidden="true"
      />
      <div className="relative flex items-start justify-between gap-3">
        <span className="inline-flex items-center rounded-2xl bg-white px-4 py-2 font-mono text-lg font-bold tracking-tight text-[#0b0b13] shadow-[0_10px_30px_-12px_rgba(255,255,255,0.5)]">
          {badge}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/20 px-2.5 py-1 text-[0.68rem] font-semibold uppercase tracking-wider text-slate-200">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: session.trackInfo.accent }}
            aria-hidden="true"
          />
          {session.trackInfo.label}
        </span>
      </div>

      <div className="relative mt-6 flex-1">
        <h2 className="text-xl font-semibold leading-snug tracking-tight text-white sm:text-2xl">
          {session.title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">
          {session.description ??
            `${session.trackInfo.label} workshop · ${session.capacity} seats available.`}
        </p>
      </div>

      <div className="relative mt-6 flex items-center justify-between gap-3 border-t border-white/10 pt-4 text-xs">
        <span className="inline-flex items-center gap-1.5 text-slate-300">
          <CalendarClock aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
          Ends {formatDate(session.endsAt, { year: true })}
        </span>
        <span
          className={cx(
            'rounded-full border px-2.5 py-1 font-medium',
            remaining <= 2
              ? 'border-amber-300/25 bg-amber-400/10 text-amber-200'
              : 'border-emerald-300/20 bg-emerald-400/10 text-emerald-200',
          )}
        >
          {formatCountdown(session.endsAt, nowMs)}
        </span>
      </div>
    </article>
  );
}

function ScheduleSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading schedule">
      <Skeleton className="h-60 w-full rounded-3xl" />
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        <Skeleton className="h-64 w-full rounded-3xl" />
        <Skeleton className="h-64 w-full rounded-3xl" />
      </div>
    </div>
  );
}

export default function SchedulePage() {
  const { workspaceId } = useApp();
  const [data, setData] = useState<PublicScheduleResponse | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; detail: string } | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!workspaceId) return;
      try {
        setLoading(true);
        setError(null);
        const response = await apiFetch<PublicScheduleResponse>('/api/v1/schedule', {
          workspaceId,
          signal,
        });
        setData(response);
        setNowMs(Date.now());
      } catch (caught) {
        if (isAbortError(caught)) return;
        const apiError = caught as ApiClientError;
        setError({
          title: apiError.problem?.title ?? 'Something went wrong',
          detail: apiError.problem?.detail ?? 'We could not load the schedule preview.',
        });
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, retryTick]);

  if (loading && !data) return <ScheduleSkeleton />;

  if (error && !data) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Schedule preview</h1>
        <ProblemBanner problem={error} onRetry={() => setRetryTick((tick) => tick + 1)} />
      </div>
    );
  }

  if (!data) return null;

  const { workspace, sessions } = data;
  const degraded = data.meta.degraded.length > 0;

  return (
    <div className="space-y-6 animate-rise">
      {degraded ? (
        <p
          role="status"
          className="rounded-2xl border border-amber-300/20 bg-amber-400/[0.07] px-4 py-3 text-sm text-amber-100"
        >
          Catalog metadata is temporarily unavailable — showing default track labels.
        </p>
      ) : null}

      <section
        className="glass-card relative overflow-hidden rounded-3xl p-6 sm:p-9"
        style={{
          background: `radial-gradient(700px 280px at 12% 0%, ${workspace.accent}3d, transparent 65%), linear-gradient(135deg, rgba(23,23,37,0.95), rgba(12,12,20,0.96))`,
        }}
      >
        <div
          className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full opacity-30 blur-3xl"
          style={{ backgroundColor: workspace.accent }}
          aria-hidden="true"
        />
        <div className="relative">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-xs font-medium text-slate-200">
              <Eye aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              Public schedule preview
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs text-faint">
              <Sparkles aria-hidden="true" className="h-3 w-3" />
              Synthetic workspace
            </span>
          </div>

          <div className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex items-start gap-4">
              <span
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-base font-bold"
                style={{ backgroundColor: `${workspace.accent}2e`, color: workspace.accent }}
                aria-hidden="true"
              >
                {workspace.initials}
              </span>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                  {workspace.name}
                </h1>
                <p className="mt-1.5 text-sm text-slate-300 sm:text-base">{workspace.tagline}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/25 px-3.5 py-1.5 text-sm font-medium text-slate-100">
                <Tag aria-hidden="true" className="h-4 w-4 text-accent" />
                {sessions.length} live {sessions.length === 1 ? 'session' : 'sessions'}
              </span>
              <Link href="/sessions" className={buttonStyles('secondary', 'sm')}>
                <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                Manage sessions
              </Link>
            </div>
          </div>

          <p className="mt-6 max-w-2xl text-sm leading-relaxed text-slate-300">
            This is what attendees see on the {workspace.name} public schedule today. Only sessions
            that are live right now appear here — scheduled sessions join automatically when their
            start date arrives.
          </p>
        </div>
      </section>

      {sessions.length > 0 ? (
        <section aria-label="Live sessions" className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {sessions.map((session) => (
            <ScheduleCard key={session.id} session={session} nowMs={nowMs} />
          ))}
        </section>
      ) : (
        <EmptyState
          icon={Store}
          title="No live sessions right now"
          description="Your schedule will show sessions as soon as they go live. Create one and publish it, or schedule it for later."
          action={
            <Link href="/sessions/new" className={buttonStyles('primary')}>
              Create a session
            </Link>
          }
        />
      )}

      <p className="text-center text-xs text-faint">
        Preview only · Synthetic data · Sessions shown here are fetched from the same domain API
        that powers the workspace portal.
      </p>
    </div>
  );
}
