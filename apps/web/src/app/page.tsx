'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CalendarClock,
  FilePenLine,
  Layers,
  Megaphone,
  Radio,
  Sparkles,
  Store,
} from 'lucide-react';
import type { SessionView, DashboardResponse } from '@mcp/shared';
import { buttonStyles } from '@/components/ui/Button';
import { CapacityChip, TrackChip, StatusBadge } from '@/components/ui/Badge';
import { EmptyState, ProblemBanner, Skeleton } from '@/components/ui/States';
import { apiFetch, isAbortError, type ApiClientError } from '@/lib/api';
import { cx } from '@/lib/cx';
import {
  daysLeft,
  formatCountdown,
  formatDate,
  formatDateRange,
  formatRelative,
  percentElapsed,
} from '@/lib/format';
import { buildTimeline, timelineAxis } from '@/lib/timeline';
import { useApp, useWorkspace } from '@/providers/AppProvider';

interface LoadedDashboard {
  data: DashboardResponse;
  loadedAt: number;
}

const KPI_TONES = {
  emerald: 'border-emerald-300/20 bg-emerald-400/10 text-emerald-200',
  amber: 'border-amber-300/20 bg-amber-400/10 text-amber-200',
  violet: 'border-accent/25 bg-accent/10 text-[#cfc8ff]',
  cyan: 'border-teal-300/20 bg-teal-400/10 text-teal-200',
} as const;

function KpiCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  hint: string;
  icon: typeof Radio;
  tone: keyof typeof KPI_TONES;
}) {
  return (
    <div className="glass-card rounded-2xl p-5 transition-transform duration-200 hover:-translate-y-0.5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted">{label}</p>
        <span
          className={cx(
            'flex h-8 w-8 items-center justify-center rounded-xl border',
            KPI_TONES[tone],
          )}
        >
          <Icon aria-hidden="true" className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-3 font-mono text-3xl font-semibold tracking-tight text-ink tabular-nums">
        {value}
      </p>
      <p className="mt-1 text-xs text-faint">{hint}</p>
    </div>
  );
}

function LiveCard({ session, nowMs }: { session: SessionView; nowMs: number }) {
  const progress = percentElapsed(session.startsAt, session.endsAt, nowMs);
  const remaining = daysLeft(session.endsAt, nowMs);
  return (
    <Link
      href={`/sessions/detail?id=${session.id}`}
      className="group block rounded-2xl border border-line bg-white/[0.02] p-4 transition-all duration-200 hover:border-accent/40 hover:bg-white/[0.04]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink group-hover:text-white">
            {session.title}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <TrackChip track={session.trackInfo} />
            <CapacityChip capacity={session.capacity} />
          </div>
        </div>
        <span className="shrink-0 rounded-full border border-emerald-300/20 bg-emerald-400/10 px-2.5 py-1 text-xs font-medium text-emerald-200">
          Ends in {remaining} {remaining === 1 ? 'day' : 'days'}
        </span>
      </div>
      <div className="mt-4">
        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-300"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="mt-2 flex items-center justify-between text-[0.7rem] text-faint">
          <span>{formatDateRange(session.startsAt, session.endsAt)}</span>
          <span>{progress}% elapsed</span>
        </div>
      </div>
    </Link>
  );
}

function UpcomingRow({ session, nowMs }: { session: SessionView; nowMs: number }) {
  return (
    <Link
      href={`/sessions/detail?id=${session.id}`}
      className="group flex items-center gap-4 rounded-2xl border border-line bg-white/[0.02] p-3.5 transition-all duration-200 hover:border-amber-300/30 hover:bg-white/[0.04]"
    >
      <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-amber-300/20 bg-amber-400/10 text-amber-100">
        <span className="text-[0.62rem] font-semibold uppercase tracking-wider">
          {formatDate(session.startsAt).split(' ')[0]}
        </span>
        <span className="font-mono text-base font-semibold leading-none">
          {formatDate(session.startsAt).split(' ')[1]}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{session.title}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <TrackChip track={session.trackInfo} />
          <CapacityChip capacity={session.capacity} />
        </div>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-xs font-medium text-amber-200">
          {formatCountdown(session.startsAt, nowMs)}
        </p>
        <p className="mt-0.5 text-[0.7rem] text-faint">
          {formatDateRange(session.startsAt, session.endsAt)}
        </p>
      </div>
    </Link>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading overview">
      <Skeleton className="h-56 w-full rounded-3xl" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className="h-32 w-full rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-[1.15fr_1fr]">
        <Skeleton className="h-72 w-full rounded-3xl" />
        <Skeleton className="h-72 w-full rounded-3xl" />
      </div>
    </div>
  );
}

export default function OverviewPage() {
  const { workspaceId } = useApp();
  const workspaceContext = useWorkspace();
  const [loaded, setLoaded] = useState<LoadedDashboard | null>(null);
  const [error, setError] = useState<{ title: string; detail: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryTick, setRetryTick] = useState(0);
  const [greeting, setGreeting] = useState('Welcome back');

  useEffect(() => {
    const hour = new Date().getHours();
    setGreeting(hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening');
  }, []);

  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    async function load() {
      try {
        setLoading(true);
        setError(null);
        const data = await apiFetch<DashboardResponse>('/api/v1/dashboard', {
          workspaceId,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setLoaded({ data, loadedAt: Date.now() });
      } catch (caught) {
        if (isAbortError(caught)) return;
        const apiError = caught as ApiClientError;
        setError({
          title: apiError.problem?.title ?? 'Something went wrong',
          detail: apiError.problem?.detail ?? 'We could not load the overview. Please try again.',
        });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [workspaceId, retryTick]);

  const data = loaded?.data ?? null;
  const nowMs = loaded?.loadedAt ?? Date.now();
  const degrades = Boolean(data?.meta.degraded.length);

  const timeline = useMemo(() => {
    if (!data) return [];
    return buildTimeline([...data.live, ...data.upcoming], nowMs);
  }, [data, nowMs]);

  if (loading && !data) return <OverviewSkeleton />;

  if (error && !data) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Overview</h1>
        <ProblemBanner problem={error} onRetry={() => setRetryTick((tick) => tick + 1)} />
      </div>
    );
  }

  if (!data) return null;

  const firstName = workspaceContext.workspace.operator.name.split(' ')[0] ?? 'there';
  const nextUpcoming = data.upcoming[0] ?? null;
  const nextLive = data.live[0] ?? null;
  const axis = timelineAxis(nowMs);

  return (
    <div className="space-y-6 animate-rise">
      {/* Hero */}
      <section className="hero-glow relative overflow-hidden rounded-3xl border border-line p-6 sm:p-8">
        <div
          className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-accent/20 blur-3xl"
          aria-hidden="true"
        />
        <div className="relative grid gap-8 lg:grid-cols-[1.35fr_1fr] lg:items-center">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-xs font-medium text-slate-200">
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              {data.workspace.name} · Program workspace
            </span>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              {greeting}, {firstName}.
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
              Launch a workshop session in minutes — no ops ticket, no waiting. Create it, pick your
              window, and open it to attendees.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href="/sessions/new" className={buttonStyles('primary', 'lg')}>
                <Megaphone aria-hidden="true" className="h-4 w-4" />
                New session
              </Link>
              <Link href="/schedule" className={buttonStyles('secondary', 'lg')}>
                <Store aria-hidden="true" className="h-4 w-4" />
                View schedule
              </Link>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-5">
            <p className="text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-faint">
              Next up
            </p>
            {nextUpcoming ? (
              <div className="mt-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="truncate text-base font-semibold text-ink">{nextUpcoming.title}</p>
                  <StatusBadge status={nextUpcoming.status} />
                </div>
                <p className="mt-1 text-sm text-muted">
                  Starts {formatCountdown(nextUpcoming.startsAt, nowMs)} ·{' '}
                  {formatDateRange(nextUpcoming.startsAt, nextUpcoming.endsAt)}
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <TrackChip track={nextUpcoming.trackInfo} />
                  <CapacityChip capacity={nextUpcoming.capacity} />
                </div>
              </div>
            ) : nextLive ? (
              <div className="mt-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="truncate text-base font-semibold text-ink">{nextLive.title}</p>
                  <StatusBadge status={nextLive.status} />
                </div>
                <p className="mt-1 text-sm text-muted">
                  Live now · ends {formatRelative(nextLive.endsAt, nowMs)}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-muted">
                Nothing is scheduled yet. Create your first session to fill this spot.
              </p>
            )}
            <Link
              href="/sessions"
              className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-accent transition-colors hover:text-[#b3a8ff]"
            >
              Open session manager
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {degrades ? (
        <p
          role="status"
          className="rounded-2xl border border-amber-300/20 bg-amber-400/[0.07] px-4 py-3 text-sm text-amber-100"
        >
          Track metadata is temporarily unavailable — showing default labels. Session data is live
          and unaffected.
        </p>
      ) : null}

      {/* KPIs */}
      <section aria-label="Workspace metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Live now"
          value={data.summary.byStatus.active}
          hint="Open for attendees right now"
          icon={Radio}
          tone="emerald"
        />
        <KpiCard
          label="Scheduled"
          value={data.summary.byStatus.scheduled}
          hint={
            nextUpcoming ? `Next: ${formatDate(nextUpcoming.startsAt)}` : 'Nothing scheduled yet'
          }
          icon={CalendarClock}
          tone="amber"
        />
        <KpiCard
          label="Drafts"
          value={data.summary.byStatus.draft}
          hint="Waiting to be launched"
          icon={FilePenLine}
          tone="violet"
        />
        <KpiCard
          label="All sessions"
          value={data.summary.total}
          hint="Across every status"
          icon={Layers}
          tone="cyan"
        />
      </section>

      {/* Live + upcoming */}
      <section className="grid gap-6 xl:grid-cols-[1.15fr_1fr]">
        <div className="glass-card rounded-3xl p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-ink">Live right now</h2>
              <p className="mt-0.5 text-sm text-muted">Sessions attendees can join right now.</p>
            </div>
            <Link
              href="/sessions?status=active"
              className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:text-[#b3a8ff]"
            >
              View all
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
          {data.live.length > 0 ? (
            <div className="space-y-3">
              {data.live.map((session) => (
                <LiveCard key={session.id} session={session} nowMs={nowMs} />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={Megaphone}
              title="Nothing live right now"
              description="Publish a session and it will appear here and on your schedule immediately."
              action={
                <Link href="/sessions/new" className={buttonStyles('primary', 'sm')}>
                  Create session
                </Link>
              }
            />
          )}
        </div>

        <div className="glass-card rounded-3xl p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-ink">Starting soon</h2>
              <p className="mt-0.5 text-sm text-muted">
                Scheduled sessions waiting for their start date.
              </p>
            </div>
            <Link
              href="/sessions?status=scheduled"
              className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:text-[#b3a8ff]"
            >
              View all
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
          {data.upcoming.length > 0 ? (
            <div className="space-y-3">
              {data.upcoming.map((session) => (
                <UpcomingRow key={session.id} session={session} nowMs={nowMs} />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={CalendarClock}
              title="No upcoming launches"
              description="Schedule a session with a future start date and it will show up here."
              action={
                <Link href="/sessions/new" className={buttonStyles('secondary', 'sm')}>
                  Schedule a session
                </Link>
              }
            />
          )}
        </div>
      </section>

      {/* 14-day timeline */}
      <section className="glass-card rounded-3xl p-5 sm:p-6">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-ink">Next 14 days</h2>
            <p className="mt-0.5 text-sm text-muted">
              A quick view of what is live and what is about to start.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" /> Live
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-300" aria-hidden="true" /> Scheduled
            </span>
          </div>
        </div>

        {timeline.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
            No live or scheduled sessions fall within the next 14 days.
          </p>
        ) : (
          <div className="space-y-3">
            {timeline.map((item) => (
              <div key={item.id} className="flex items-center gap-3 sm:gap-4">
                <p className="w-28 shrink-0 truncate text-xs font-medium text-slate-300 sm:w-48 sm:text-sm">
                  {item.title}
                </p>
                <div className="relative h-7 flex-1 overflow-hidden rounded-lg border border-line bg-white/[0.02]">
                  <div
                    className={cx(
                      'absolute inset-y-1 rounded-md',
                      item.status === 'active'
                        ? 'bg-gradient-to-r from-emerald-400/90 to-teal-300/80 shadow-[0_0_18px_-4px_rgba(52,211,153,0.8)]'
                        : 'bg-gradient-to-r from-amber-300/80 to-orange-300/70',
                    )}
                    style={{ left: `${item.leftPct}%`, width: `${item.widthPct}%` }}
                    title={`${item.title}: ${formatDateRange(item.startsAt, item.endsAt)}`}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 flex justify-between border-t border-line/70 pt-2 text-[0.68rem] text-faint sm:ml-32 sm:pl-4">
          {axis.map((mark) => (
            <span key={mark.offsetDays} className="text-center">
              {mark.offsetDays === 0 ? 'Today' : formatDate(mark.iso)}
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}
