'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CalendarClock, Eye, Sparkles, Store, Tag } from 'lucide-react';
import type { CampaignView, StorefrontResponse } from '@mcp/shared';
import { buttonStyles } from '@/components/ui/Button';
import { EmptyState, ProblemBanner, Skeleton } from '@/components/ui/States';
import { apiFetch, isAbortError, type ApiClientError } from '@/lib/api';
import { cx } from '@/lib/cx';
import {
  daysLeft,
  formatCountdown,
  formatDate,
  formatDiscountBadge,
  formatDiscountLabel,
} from '@/lib/format';
import { useApp } from '@/providers/AppProvider';

function OfferCard({ campaign, nowMs }: { campaign: CampaignView; nowMs: number }) {
  const remaining = daysLeft(campaign.endsAt, nowMs);
  const badge = formatDiscountBadge(campaign.discountType, campaign.discountValue);
  return (
    <article
      className="glass-card group relative flex flex-col overflow-hidden rounded-3xl p-6 transition-all duration-300 hover:-translate-y-1 hover:border-white/20"
      aria-label={`${campaign.title} — ${badge}`}
    >
      <div
        className="pointer-events-none absolute -right-14 -top-16 h-44 w-44 rounded-full opacity-30 blur-3xl transition-opacity duration-300 group-hover:opacity-45"
        style={{ backgroundColor: campaign.categoryInfo.accent }}
        aria-hidden="true"
      />
      <div className="relative flex items-start justify-between gap-3">
        <span className="inline-flex items-center rounded-2xl bg-white px-4 py-2 font-mono text-lg font-bold tracking-tight text-[#0b0b13] shadow-[0_10px_30px_-12px_rgba(255,255,255,0.5)]">
          {badge}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/20 px-2.5 py-1 text-[0.68rem] font-semibold uppercase tracking-wider text-slate-200">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: campaign.categoryInfo.accent }}
            aria-hidden="true"
          />
          {campaign.categoryInfo.label}
        </span>
      </div>

      <div className="relative mt-6 flex-1">
        <h2 className="text-xl font-semibold leading-snug tracking-tight text-white sm:text-2xl">
          {campaign.title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">
          {campaign.description ??
            `${formatDiscountLabel(campaign.discountType, campaign.discountValue)} on ${campaign.categoryInfo.label.toLowerCase()}.`}
        </p>
      </div>

      <div className="relative mt-6 flex items-center justify-between gap-3 border-t border-white/10 pt-4 text-xs">
        <span className="inline-flex items-center gap-1.5 text-slate-300">
          <CalendarClock aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
          Ends {formatDate(campaign.endsAt, { year: true })}
        </span>
        <span
          className={cx(
            'rounded-full border px-2.5 py-1 font-medium',
            remaining <= 2
              ? 'border-amber-300/25 bg-amber-400/10 text-amber-200'
              : 'border-emerald-300/20 bg-emerald-400/10 text-emerald-200',
          )}
        >
          {formatCountdown(campaign.endsAt, nowMs)}
        </span>
      </div>
    </article>
  );
}

function StorefrontSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading storefront">
      <Skeleton className="h-60 w-full rounded-3xl" />
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        <Skeleton className="h-64 w-full rounded-3xl" />
        <Skeleton className="h-64 w-full rounded-3xl" />
      </div>
    </div>
  );
}

export default function StorefrontPage() {
  const { merchantId } = useApp();
  const [data, setData] = useState<StorefrontResponse | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; detail: string } | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!merchantId) return;
      try {
        setLoading(true);
        setError(null);
        const response = await apiFetch<StorefrontResponse>('/api/v1/storefront', {
          merchantId,
          signal,
        });
        setData(response);
        setNowMs(Date.now());
      } catch (caught) {
        if (isAbortError(caught)) return;
        const apiError = caught as ApiClientError;
        setError({
          title: apiError.problem?.title ?? 'Something went wrong',
          detail: apiError.problem?.detail ?? 'We could not load the storefront preview.',
        });
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [merchantId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, retryTick]);

  if (loading && !data) return <StorefrontSkeleton />;

  if (error && !data) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Storefront preview</h1>
        <ProblemBanner problem={error} onRetry={() => setRetryTick((tick) => tick + 1)} />
      </div>
    );
  }

  if (!data) return null;

  const { merchant, campaigns } = data;
  const degraded = data.meta.degraded.length > 0;

  return (
    <div className="space-y-6 animate-rise">
      {degraded ? (
        <p
          role="status"
          className="rounded-2xl border border-amber-300/20 bg-amber-400/[0.07] px-4 py-3 text-sm text-amber-100"
        >
          Catalog metadata is temporarily unavailable — showing default category labels.
        </p>
      ) : null}

      <section
        className="glass-card relative overflow-hidden rounded-3xl p-6 sm:p-9"
        style={{
          background: `radial-gradient(700px 280px at 12% 0%, ${merchant.accent}3d, transparent 65%), linear-gradient(135deg, rgba(23,23,37,0.95), rgba(12,12,20,0.96))`,
        }}
      >
        <div
          className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full opacity-30 blur-3xl"
          style={{ backgroundColor: merchant.accent }}
          aria-hidden="true"
        />
        <div className="relative">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-xs font-medium text-slate-200">
              <Eye aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              Customer storefront preview
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs text-faint">
              <Sparkles aria-hidden="true" className="h-3 w-3" />
              Synthetic merchant
            </span>
          </div>

          <div className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex items-start gap-4">
              <span
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-base font-bold"
                style={{ backgroundColor: `${merchant.accent}2e`, color: merchant.accent }}
                aria-hidden="true"
              >
                {merchant.initials}
              </span>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                  {merchant.name}
                </h1>
                <p className="mt-1.5 text-sm text-slate-300 sm:text-base">{merchant.tagline}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/25 px-3.5 py-1.5 text-sm font-medium text-slate-100">
                <Tag aria-hidden="true" className="h-4 w-4 text-accent" />
                {campaigns.length} live {campaigns.length === 1 ? 'offer' : 'offers'}
              </span>
              <Link href="/campaigns" className={buttonStyles('secondary', 'sm')}>
                <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                Manage campaigns
              </Link>
            </div>
          </div>

          <p className="mt-6 max-w-2xl text-sm leading-relaxed text-slate-300">
            This is what shoppers see on {merchant.name}&apos;s storefront today. Only campaigns
            that are live right now appear here — scheduled campaigns join automatically when their
            start date arrives.
          </p>
        </div>
      </section>

      {campaigns.length > 0 ? (
        <section aria-label="Live offers" className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {campaigns.map((campaign) => (
            <OfferCard key={campaign.id} campaign={campaign} nowMs={nowMs} />
          ))}
        </section>
      ) : (
        <EmptyState
          icon={Store}
          title="No live offers right now"
          description="Your storefront will show campaigns as soon as they go live. Create one and publish it, or schedule it for later."
          action={
            <Link href="/campaigns/new" className={buttonStyles('primary')}>
              Create a campaign
            </Link>
          }
        />
      )}

      <p className="text-center text-xs text-faint">
        Preview only · Synthetic data · Campaigns shown here are fetched from the same domain API
        that powers the merchant portal.
      </p>
    </div>
  );
}
