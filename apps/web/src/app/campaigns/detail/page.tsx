'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  CalendarClock,
  ChartNoAxesColumn,
  Clock,
  Eye,
  History,
  Megaphone,
  Pencil,
  Play,
  Power,
  Sparkles,
  Store,
  Undo2,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  ACTION_LABELS,
  EVENT_LABELS,
  STATUS_LABELS,
  type CampaignAction,
  type CampaignEvent,
  type CampaignEventType,
  type CampaignMutationResponse,
  type CampaignViewDetailResponse,
  type DiscountType,
} from '@mcp/shared';
import { Button, buttonStyles } from '@/components/ui/Button';
import { CategoryChip, DiscountChip, StatusBadge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { ProblemBanner, Skeleton } from '@/components/ui/States';
import { apiFetch, isAbortError, type ApiClientError } from '@/lib/api';
import { cx } from '@/lib/cx';
import {
  durationDays,
  formatCountdown,
  formatDateRange,
  formatDateTime,
  formatDiscountBadge,
  formatRelative,
  percentElapsed,
} from '@/lib/format';
import { useApp } from '@/providers/AppProvider';
import { useToast } from '@/providers/ToastProvider';

interface PendingAction {
  action: CampaignAction;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  successTitle: string;
  successDescription: string;
}

interface ActionButtonItem {
  kind: 'action' | 'edit';
  label: string;
  variant: 'primary' | 'secondary' | 'danger';
  icon: typeof Play;
  pending?: PendingAction;
}

interface CampaignActions {
  list: ActionButtonItem[];
  windowEnded: boolean;
  windowFuture: boolean;
  windowContainsNow: boolean;
}

const EVENT_DOT: Record<CampaignEventType, string> = {
  created: 'bg-slate-300',
  updated: 'bg-sky-300',
  scheduled: 'bg-amber-300',
  published: 'bg-emerald-300',
  unscheduled: 'bg-amber-200',
  activated: 'bg-emerald-300',
  ended: 'bg-zinc-400',
  cancelled: 'bg-rose-300',
};

const OFFER_COPY: Record<DiscountType, { title: string; helper: string }> = {
  percentage: {
    title: 'Percentage discount',
    helper: 'A percentage is taken off eligible items while the campaign is live.',
  },
  fixed: {
    title: 'Fixed amount discount',
    helper: 'A fixed amount (in USD) is taken off while the campaign is live.',
  },
};

function DetailSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading campaign">
      <Skeleton className="h-5 w-32 rounded-lg" />
      <Skeleton className="h-40 w-full rounded-3xl" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Skeleton className="h-44 w-full rounded-3xl" />
          <Skeleton className="h-72 w-full rounded-3xl" />
        </div>
        <div className="space-y-6">
          <Skeleton className="h-64 w-full rounded-3xl" />
          <Skeleton className="h-64 w-full rounded-3xl" />
        </div>
      </div>
    </div>
  );
}

function AuditTrail({ events, nowMs }: { events: CampaignEvent[]; nowMs: number }) {
  return (
    <ol className="relative space-y-5 before:absolute before:bottom-2 before:left-[5px] before:top-2 before:w-px before:bg-line">
      {events.map((event) => (
        <li key={event.id} className="relative pl-7">
          <span
            aria-hidden="true"
            className={cx(
              'absolute left-0 top-1.5 h-[11px] w-[11px] rounded-full ring-4 ring-[#0e0e17]',
              EVENT_DOT[event.type],
            )}
          />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-sm font-medium text-ink">{EVENT_LABELS[event.type]}</p>
            {event.toStatus ? (
              <span className="text-xs text-faint">
                {event.fromStatus ? `${STATUS_LABELS[event.fromStatus]} → ` : ''}
                {STATUS_LABELS[event.toStatus]}
              </span>
            ) : null}
          </div>
          {event.note ? (
            <p className="mt-1 text-sm leading-relaxed text-muted">{event.note}</p>
          ) : null}
          <p className="mt-1 text-xs text-faint">
            {event.actor} · {formatDateTime(event.createdAt, { year: true })} (
            {formatRelative(event.createdAt, nowMs)})
          </p>
        </li>
      ))}
    </ol>
  );
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-faint">{label}</dt>
      <dd className="min-w-0 text-right text-slate-200">{children}</dd>
    </div>
  );
}

function CampaignDetailContent() {
  const searchParams = useSearchParams();
  const id = searchParams.get('id') ?? '';
  const { merchantId, session: appSession } = useApp();
  const { toast } = useToast();

  const [detail, setDetail] = useState<CampaignViewDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ status: number; title: string; detail: string } | null>(
    null,
  );
  const [actionError, setActionError] = useState<{ title: string; detail: string } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [busyAction, setBusyAction] = useState<CampaignAction | null>(null);

  const load = useCallback(
    async (options: { signal?: AbortSignal; silent?: boolean } = {}) => {
      if (!merchantId || !id) return;
      try {
        if (!options.silent) setLoading(true);
        const response = await apiFetch<CampaignViewDetailResponse>(
          `/api/v1/campaigns/${encodeURIComponent(id)}`,
          { merchantId, signal: options.signal },
        );
        setDetail(response);
        setError(null);
        setNowMs(Date.now());
      } catch (caught) {
        if (isAbortError(caught)) return;
        const apiError = caught as ApiClientError;
        const problem = {
          status: apiError.problem?.status ?? 0,
          title: apiError.problem?.title ?? 'Something went wrong',
          detail: apiError.problem?.detail ?? 'We could not load this campaign.',
        };
        if (options.silent) {
          setActionError(problem);
        } else {
          setError(problem);
        }
      } finally {
        if (!options.signal?.aborted && !options.silent) setLoading(false);
      }
    },
    [id, merchantId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load({ signal: controller.signal });
    return () => controller.abort();
  }, [load, retryTick]);

  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const schedulingEnabled = appSession?.features.scheduling ?? true;

  const actions = useMemo<CampaignActions>(() => {
    if (!detail) {
      return { list: [], windowEnded: false, windowFuture: false, windowContainsNow: false };
    }
    const { campaign } = detail;
    const startsMs = Date.parse(campaign.startsAt);
    const endsMs = Date.parse(campaign.endsAt);
    const windowContainsNow = startsMs <= nowMs && nowMs < endsMs;
    const windowFuture = startsMs > nowMs;
    const windowEnded = endsMs <= nowMs;

    if (campaign.status === 'draft') {
      const list: ActionButtonItem[] = [];

      if (windowContainsNow) {
        list.push({
          kind: 'action',
          label: 'Publish now',
          variant: 'primary',
          icon: Megaphone,
          pending: {
            action: 'publish',
            title: 'Publish this campaign now?',
            description: `“${campaign.title}” will become visible on your storefront immediately.`,
            confirmLabel: 'Publish now',
            successTitle: 'Campaign is live',
            successDescription: `“${campaign.title}” is now visible on your storefront.`,
          },
        });
      } else if (windowFuture && schedulingEnabled) {
        list.push({
          kind: 'action',
          label: 'Schedule campaign',
          variant: 'primary',
          icon: CalendarClock,
          pending: {
            action: 'schedule',
            title: 'Schedule this campaign?',
            description: `“${campaign.title}” will go live automatically on ${formatDateTime(campaign.startsAt, { year: true })}.`,
            confirmLabel: 'Schedule campaign',
            successTitle: 'Campaign scheduled',
            successDescription: `“${campaign.title}” will go live automatically on its start date.`,
          },
        });
      }

      list.push({ kind: 'edit', label: 'Edit draft', variant: 'secondary', icon: Pencil });
      list.push({
        kind: 'action',
        label: 'Cancel campaign',
        variant: 'danger',
        icon: XCircle,
        pending: {
          action: 'cancel',
          title: 'Cancel this campaign?',
          description:
            'It will never go live and this cannot be undone. You can always create a new campaign instead.',
          confirmLabel: 'Cancel campaign',
          destructive: true,
          successTitle: 'Campaign cancelled',
          successDescription: `“${campaign.title}” was cancelled before launch.`,
        },
      });
      return { list, windowEnded, windowFuture, windowContainsNow };
    }

    if (campaign.status === 'scheduled') {
      return {
        list: [
          {
            kind: 'action' as const,
            label: 'Move back to draft',
            variant: 'secondary' as const,
            icon: Undo2,
            pending: {
              action: 'unschedule' as CampaignAction,
              title: 'Move this campaign back to draft?',
              description:
                'It will stop being scheduled. You can edit it, schedule it again or publish it later.',
              confirmLabel: 'Move to draft',
              successTitle: 'Campaign moved to draft',
              successDescription: `“${campaign.title}” is a draft again.`,
            },
          },
          {
            kind: 'action' as const,
            label: 'Cancel campaign',
            variant: 'danger' as const,
            icon: XCircle,
            pending: {
              action: 'cancel' as CampaignAction,
              title: 'Cancel this campaign?',
              description: `“${campaign.title}” is scheduled and will never go live. This cannot be undone.`,
              confirmLabel: 'Cancel campaign',
              destructive: true,
              successTitle: 'Campaign cancelled',
              successDescription: `“${campaign.title}” was cancelled before launch.`,
            },
          },
        ],
        windowEnded,
        windowFuture,
        windowContainsNow,
      };
    }

    if (campaign.status === 'active') {
      return {
        list: [
          {
            kind: 'action' as const,
            label: 'End campaign',
            variant: 'danger' as const,
            icon: Power,
            pending: {
              action: 'end' as CampaignAction,
              title: 'End this campaign now?',
              description: `“${campaign.title}” will be removed from your storefront immediately. Ending a campaign cannot be undone; create a new campaign to run another offer.`,
              confirmLabel: 'End campaign',
              destructive: true,
              successTitle: 'Campaign ended',
              successDescription: `“${campaign.title}” is no longer visible on your storefront.`,
            },
          },
        ],
        windowEnded,
        windowFuture,
        windowContainsNow,
      };
    }

    return { list: [], windowEnded, windowFuture, windowContainsNow };
  }, [detail, nowMs, schedulingEnabled]);

  const confirmPendingAction = async () => {
    if (!pending || !merchantId || !detail) return;
    const action = pending.action;
    try {
      setBusyAction(action);
      setActionError(null);
      await apiFetch<CampaignMutationResponse>(`/api/v1/campaigns/${detail.campaign.id}/actions`, {
        method: 'POST',
        merchantId,
        body: { action },
      });
      toast({
        variant: 'success',
        title: pending.successTitle,
        description: pending.successDescription,
      });
      setPending(null);
      await load({ silent: true });
    } catch (caught) {
      const apiError = caught as ApiClientError;
      const problem = {
        title: apiError.problem?.title ?? 'Action failed',
        detail: apiError.problem?.detail ?? 'The campaign could not be updated. Please try again.',
      };
      setActionError(problem);
      toast({ variant: 'error', title: problem.title, description: problem.detail });
      setPending(null);
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !detail) return <DetailSkeleton />;

  if (error || !detail) {
    return (
      <div className="space-y-5">
        <Link
          href="/campaigns"
          className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Back to campaigns
        </Link>
        {error?.status === 404 ? (
          <div className="glass-card rounded-3xl p-8 text-center">
            <h1 className="text-xl font-semibold text-ink">Campaign not found</h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted">
              This campaign does not exist in your workspace, or the link is out of date.
            </p>
            <Link href="/campaigns" className={buttonStyles('primary', 'md', 'mt-5')}>
              View all campaigns
            </Link>
          </div>
        ) : (
          <ProblemBanner
            problem={error ?? { title: 'Something went wrong', detail: 'Try again.' }}
            onRetry={() => setRetryTick((tick) => tick + 1)}
          />
        )}
      </div>
    );
  }

  const { campaign, events } = detail;
  const createdEvent = events.find((event) => event.type === 'created');
  const progress = percentElapsed(campaign.startsAt, campaign.endsAt, nowMs);
  const startsMs = Date.parse(campaign.startsAt);
  const endsMs = Date.parse(campaign.endsAt);
  const timingHint =
    campaign.status === 'active'
      ? `Live · ends ${formatCountdown(campaign.endsAt, nowMs)}`
      : campaign.status === 'scheduled'
        ? `Goes live ${formatCountdown(campaign.startsAt, nowMs)}`
        : campaign.status === 'draft'
          ? startsMs > nowMs
            ? schedulingEnabled
              ? `Window starts ${formatCountdown(campaign.startsAt, nowMs)}`
              : 'Scheduling is in dark launch for this workspace'
            : endsMs <= nowMs
              ? 'The campaign window has already ended — edit the draft to pick new dates'
              : 'Window includes right now — ready to publish'
          : campaign.status === 'ended'
            ? `Ended ${formatRelative(campaign.endedAt ?? campaign.endsAt, nowMs)}`
            : `Cancelled ${formatRelative(campaign.updatedAt, nowMs)}`;

  return (
    <div className="space-y-6 animate-rise">
      <Link
        href="/campaigns"
        className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink"
      >
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        All campaigns
      </Link>

      {/* Header */}
      <section className="glass-card relative overflow-hidden rounded-3xl p-6 sm:p-7">
        <div
          className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full opacity-25 blur-3xl"
          style={{ backgroundColor: campaign.categoryInfo.accent }}
          aria-hidden="true"
        />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={campaign.status} />
              <CategoryChip category={campaign.categoryInfo} />
              <DiscountChip type={campaign.discountType} value={campaign.discountValue} />
            </div>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              {campaign.title}
            </h1>
            {campaign.description ? (
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                {campaign.description}
              </p>
            ) : null}
            <p className="mt-4 text-xs text-faint">
              Created {formatDateTime(campaign.createdAt, { year: true })}
              {createdEvent ? ` by ${createdEvent.actor}` : ''} · Updated{' '}
              {formatRelative(campaign.updatedAt, nowMs)}
            </p>
            <p className="mt-3 inline-flex items-center gap-1.5 text-sm text-slate-300">
              {campaign.status === 'active' ? (
                <Zap aria-hidden="true" className="h-4 w-4 text-emerald-300" />
              ) : campaign.status === 'scheduled' ? (
                <CalendarClock aria-hidden="true" className="h-4 w-4 text-amber-300" />
              ) : (
                <Clock aria-hidden="true" className="h-4 w-4 text-faint" />
              )}
              {timingHint}
            </p>
          </div>

          <div className="flex shrink-0 flex-col gap-2 sm:flex-row lg:flex-col lg:items-stretch">
            {actions.list.map((item) => {
              const Icon = item.icon;
              if (item.kind === 'edit') {
                return (
                  <Link
                    key={item.label}
                    href={`/campaigns/edit?id=${campaign.id}`}
                    className={buttonStyles(item.variant)}
                  >
                    <Icon aria-hidden="true" className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              }
              return (
                <Button
                  key={item.label}
                  variant={item.variant}
                  onClick={() => item.pending && setPending(item.pending)}
                  loading={item.pending ? busyAction === item.pending.action : false}
                  disabled={busyAction !== null}
                >
                  <Icon aria-hidden="true" className="h-4 w-4" />
                  {item.label}
                </Button>
              );
            })}
            {actions.list.length === 0 ? (
              <p className="rounded-xl border border-line bg-white/[0.02] px-4 py-3 text-center text-sm text-muted">
                This campaign is read-only.
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {actionError ? <ProblemBanner problem={actionError} /> : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          {/* Offer */}
          <section className="glass-card rounded-3xl p-5 sm:p-6">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-faint">
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              The offer
            </div>
            <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="bg-gradient-to-r from-white via-[#cfc8ff] to-[#8b7bff] bg-clip-text font-mono text-5xl font-semibold tracking-tight text-transparent sm:text-6xl">
                    {formatDiscountBadge(campaign.discountType, campaign.discountValue).replace(
                      ' OFF',
                      '',
                    )}
                  </span>
                  <span className="text-lg font-medium text-muted">off</span>
                </div>
                <p className="mt-2 text-sm font-medium text-slate-200">
                  {OFFER_COPY[campaign.discountType].title} · {campaign.categoryInfo.label}
                </p>
                <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">
                  {OFFER_COPY[campaign.discountType].helper}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">
                  {campaign.discountType === 'percentage'
                    ? `${campaign.discountValue}%`
                    : `$${(campaign.discountValue / 100).toFixed(2)}`}
                </span>
                <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">
                  {campaign.categoryInfo.label}
                </span>
              </div>
            </div>
          </section>

          {/* Audit trail */}
          <section className="glass-card rounded-3xl p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                  <History aria-hidden="true" className="h-4 w-4 text-accent" />
                  Activity
                </h2>
                <p className="mt-0.5 text-sm text-muted">
                  Every status change is recorded for this campaign.
                </p>
              </div>
              <span className="rounded-full border border-line px-2.5 py-1 text-xs text-faint">
                {events.length} {events.length === 1 ? 'event' : 'events'}
              </span>
            </div>
            <AuditTrail events={events} nowMs={nowMs} />
          </section>
        </div>

        <div className="space-y-6">
          {/* Schedule */}
          <section className="glass-card rounded-3xl p-5 sm:p-6">
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              <CalendarClock aria-hidden="true" className="h-4 w-4 text-accent" />
              Schedule
            </h2>
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-line bg-white/[0.02] p-3.5">
                  <p className="text-[0.68rem] font-semibold uppercase tracking-wider text-faint">
                    Starts
                  </p>
                  <p className="mt-1.5 text-sm font-medium text-slate-100">
                    {formatDateTime(campaign.startsAt, { year: true })}
                  </p>
                </div>
                <div className="rounded-2xl border border-line bg-white/[0.02] p-3.5">
                  <p className="text-[0.68rem] font-semibold uppercase tracking-wider text-faint">
                    Ends
                  </p>
                  <p className="mt-1.5 text-sm font-medium text-slate-100">
                    {formatDateTime(campaign.endsAt, { year: true })}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between text-xs text-faint">
                <span>{formatDateRange(campaign.startsAt, campaign.endsAt)}</span>
                <span>{durationDays(campaign.startsAt, campaign.endsAt)} days</span>
              </div>
              {campaign.status === 'active' ? (
                <div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-300"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <p className="mt-2 text-xs text-muted">
                    {progress}% of the campaign window has elapsed · ends{' '}
                    {formatCountdown(campaign.endsAt, nowMs)}
                  </p>
                </div>
              ) : null}
              {campaign.status === 'scheduled' ? (
                <p className="rounded-xl border border-amber-300/20 bg-amber-400/[0.07] px-3.5 py-2.5 text-xs leading-relaxed text-amber-100">
                  Activates automatically {formatCountdown(campaign.startsAt, nowMs)}. No action
                  needed.
                </p>
              ) : null}
              {campaign.status === 'draft' && startsMs > nowMs && !schedulingEnabled ? (
                <p className="rounded-xl border border-amber-300/20 bg-amber-400/[0.07] px-3.5 py-2.5 text-xs leading-relaxed text-amber-100">
                  Scheduling is in dark launch for this workspace. Edit the draft to move the start
                  date to now or earlier if you want to publish it immediately.
                </p>
              ) : null}
            </div>
          </section>

          {/* Details */}
          <section className="glass-card rounded-3xl p-5 sm:p-6">
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              <ChartNoAxesColumn aria-hidden="true" className="h-4 w-4 text-accent" />
              Details
            </h2>
            <dl className="mt-2 divide-y divide-line/60">
              <InfoRow label="Status">
                <StatusBadge status={campaign.status} />
              </InfoRow>
              <InfoRow label="Category">
                <CategoryChip category={campaign.categoryInfo} />
              </InfoRow>
              <InfoRow label="Created">
                {formatDateTime(campaign.createdAt, { year: true })}
              </InfoRow>
              <InfoRow label="Updated">
                {formatDateTime(campaign.updatedAt, { year: true })}
              </InfoRow>
              {campaign.endedAt ? (
                <InfoRow label="Ended">{formatDateTime(campaign.endedAt, { year: true })}</InfoRow>
              ) : null}
              <InfoRow label="Campaign ID">
                <span className="break-all font-mono text-xs text-muted">{campaign.id}</span>
              </InfoRow>
            </dl>
          </section>

          {/* Storefront shortcut */}
          <section className="glass-card rounded-3xl p-5 sm:p-6">
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              <Store aria-hidden="true" className="h-4 w-4 text-accent" />
              Storefront
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              {campaign.status === 'active'
                ? 'This campaign is live and visible to shoppers right now.'
                : 'Only live campaigns are visible to shoppers on your storefront.'}
            </p>
            <Link href="/storefront" className={buttonStyles('secondary', 'sm', 'mt-4')}>
              <Eye aria-hidden="true" className="h-4 w-4" />
              Preview storefront
            </Link>
          </section>
        </div>
      </div>

      <Dialog
        open={pending !== null}
        onClose={() => {
          if (busyAction === null) setPending(null);
        }}
        title={pending?.title ?? ''}
        description={pending?.description}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setPending(null)}
              disabled={busyAction !== null}
            >
              Keep campaign
            </Button>
            <Button
              variant={pending?.destructive ? 'danger' : 'primary'}
              onClick={() => void confirmPendingAction()}
              loading={busyAction !== null}
            >
              {pending?.confirmLabel ?? ACTION_LABELS[pending?.action ?? 'publish']}
            </Button>
          </>
        }
      />
    </div>
  );
}

export default function CampaignDetailPage() {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <CampaignDetailContent />
    </Suspense>
  );
}
