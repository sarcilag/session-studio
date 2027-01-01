'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight, Search, Plus, X } from 'lucide-react';
import {
  CAMPAIGN_STATUSES,
  STATUS_LABELS,
  type CampaignStatus,
  type CampaignView,
  type CampaignViewListResponse,
} from '@mcp/shared';
import { buttonStyles, Button } from '@/components/ui/Button';
import { CategoryChip, DiscountChip, StatusBadge } from '@/components/ui/Badge';
import { EmptyState, PageHeader, ProblemBanner, Skeleton } from '@/components/ui/States';
import { apiFetch, isAbortError, type ApiClientError } from '@/lib/api';
import { cx } from '@/lib/cx';
import { clampText, formatCountdown, formatDateRange, formatRelative } from '@/lib/format';
import { useApp, useSession } from '@/providers/AppProvider';

type StatusFilter = CampaignStatus | 'all';

const TABS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'All' },
  ...CAMPAIGN_STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status] })),
];

function isStatusFilter(value: string | null): value is CampaignStatus {
  return value !== null && (CAMPAIGN_STATUSES as readonly string[]).includes(value);
}

function timingLine(campaign: CampaignView, nowMs: number): { label: string; tone: string } {
  switch (campaign.status) {
    case 'active':
      return {
        label: `Ends in ${formatCountdown(campaign.endsAt, nowMs).replace(/^in /, '')}`,
        tone: 'text-emerald-200',
      };
    case 'scheduled':
      return {
        label: `Starts ${formatCountdown(campaign.startsAt, nowMs)}`,
        tone: 'text-amber-200',
      };
    case 'ended':
      return {
        label: `Ended ${formatRelative(campaign.endedAt ?? campaign.endsAt, nowMs)}`,
        tone: 'text-zinc-400',
      };
    case 'cancelled':
      return {
        label: `Cancelled ${formatRelative(campaign.updatedAt, nowMs)}`,
        tone: 'text-rose-200',
      };
    default:
      return {
        label: `Created ${formatRelative(campaign.createdAt, nowMs)}`,
        tone: 'text-slate-400',
      };
  }
}

export function CampaignsView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { merchantId, session: appSession } = useApp();
  const session = useSession();
  const merchant = appSession?.merchant;

  const initialStatusParam = searchParams.get('status');
  const [status, setStatus] = useState<StatusFilter>(
    isStatusFilter(initialStatusParam) ? initialStatusParam : 'all',
  );
  const [category, setCategory] = useState<string>(() => {
    const initialCategory = searchParams.get('category');
    return initialCategory && session.categories.some((item) => item.id === initialCategory)
      ? initialCategory
      : 'all';
  });
  const [searchInput, setSearchInput] = useState(() => searchParams.get('q') ?? '');
  const [debouncedQ, setDebouncedQ] = useState(searchInput);

  const [items, setItems] = useState<CampaignView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<{ title: string; detail: string } | null>(null);
  const [degraded, setDegraded] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const requestSequence = useRef(0);

  // Debounce the search box.
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedQ(searchInput.trim()), 300);
    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  // Keep filters in the URL so views are shareable and survive refresh.
  useEffect(() => {
    const params = new URLSearchParams();
    if (status !== 'all') params.set('status', status);
    if (category !== 'all') params.set('category', category);
    if (debouncedQ) params.set('q', debouncedQ);
    const query = params.toString();
    router.replace(query ? `/campaigns?${query}` : '/campaigns', { scroll: false });
  }, [status, category, debouncedQ, router]);

  const buildQuery = useCallback(
    (cursor?: string) => {
      const params = new URLSearchParams();
      params.set('limit', '8');
      if (status !== 'all') params.set('status', status);
      if (category !== 'all') params.set('category', category);
      if (debouncedQ) params.set('q', debouncedQ);
      if (cursor) params.set('cursor', cursor);
      return params.toString();
    },
    [status, category, debouncedQ],
  );

  useEffect(() => {
    if (!merchantId) return;
    const controller = new AbortController();
    const sequence = ++requestSequence.current;
    async function load() {
      try {
        setLoading(true);
        setError(null);
        const data = await apiFetch<CampaignViewListResponse>(`/api/v1/campaigns?${buildQuery()}`, {
          merchantId,
          signal: controller.signal,
        });
        if (controller.signal.aborted || sequence !== requestSequence.current) return;
        setItems(data.items);
        setNextCursor(data.nextCursor);
        setDegraded(data.meta.degraded.length > 0);
        setNowMs(Date.now());
      } catch (caught) {
        if (isAbortError(caught)) return;
        const apiError = caught as ApiClientError;
        setError({
          title: apiError.problem?.title ?? 'Something went wrong',
          detail: apiError.problem?.detail ?? 'We could not load campaigns. Please try again.',
        });
      } finally {
        if (!controller.signal.aborted && sequence === requestSequence.current) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [merchantId, buildQuery, reloadTick]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || !merchantId || loadingMore) return;
    try {
      setLoadingMore(true);
      const data = await apiFetch<CampaignViewListResponse>(
        `/api/v1/campaigns?${buildQuery(nextCursor)}`,
        { merchantId },
      );
      setItems((current) => [...current, ...data.items]);
      setNextCursor(data.nextCursor);
    } catch (caught) {
      const apiError = caught as ApiClientError;
      setError({
        title: apiError.problem?.title ?? 'Something went wrong',
        detail: apiError.problem?.detail ?? 'We could not load more campaigns.',
      });
    } finally {
      setLoadingMore(false);
    }
  }, [buildQuery, loadingMore, merchantId, nextCursor]);

  const hasFilters = status !== 'all' || category !== 'all' || debouncedQ !== '';
  const clearFilters = useCallback(() => {
    setStatus('all');
    setCategory('all');
    setSearchInput('');
    setDebouncedQ('');
  }, []);

  const categoryOptions = useMemo(() => session.categories, [session.categories]);

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Campaign manager"
        title="Campaigns"
        description={`Create, schedule and manage discount campaigns for ${merchant?.name ?? 'your store'}.`}
        actions={
          <Link href="/campaigns/new" className={buttonStyles('primary')}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            New campaign
          </Link>
        }
      />

      {degraded ? (
        <p
          role="status"
          className="rounded-2xl border border-amber-300/20 bg-amber-400/[0.07] px-4 py-3 text-sm text-amber-100"
        >
          Catalog metadata is temporarily unavailable — showing default category labels.
        </p>
      ) : null}

      <div className="glass-card space-y-4 rounded-3xl p-4 sm:p-5">
        <div
          role="tablist"
          aria-label="Filter campaigns by status"
          className="flex w-full gap-1 overflow-x-auto rounded-2xl border border-line bg-black/20 p-1.5 sm:w-fit"
        >
          {TABS.map((tab) => {
            const active = status === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatus(tab.value)}
                className={cx(
                  'whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-medium transition-all duration-200',
                  active
                    ? 'bg-gradient-to-r from-accent/25 to-accent/10 text-ink shadow-[inset_0_0_0_1px_rgba(139,123,255,0.35)]'
                    : 'text-muted hover:bg-white/[0.04] hover:text-ink',
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search by title or notes…"
              aria-label="Search campaigns"
              className="field pl-10 pr-10"
            />
            {searchInput ? (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-faint transition-colors hover:bg-white/5 hover:text-ink"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          <label className="flex items-center gap-2 text-sm text-muted">
            <span className="sr-only sm:not-sr-only">Category</span>
            <select
              aria-label="Filter by category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="field h-[2.7rem] w-full cursor-pointer sm:w-48"
            >
              <option value="all">All categories</option>
              {categoryOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          {hasFilters ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <ProblemBanner problem={error} onRetry={() => setReloadTick((tick) => tick + 1)} />
      ) : null}

      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading campaigns">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-28 w-full rounded-2xl" />
          ))}
        </div>
      ) : items.length === 0 && !error ? (
        hasFilters ? (
          <EmptyState
            icon={Search}
            title="No campaigns match these filters"
            description="Try a different search term, category or status. Your campaigns are still there."
            action={
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={Plus}
            title="No campaigns yet"
            description="Create your first discount campaign: pick an offer, choose your window and launch it in minutes."
            action={
              <Link href="/campaigns/new" className={buttonStyles('primary')}>
                <Plus aria-hidden="true" className="h-4 w-4" />
                Create your first campaign
              </Link>
            }
          />
        )
      ) : (
        <div className="space-y-3">
          {items.map((campaign) => {
            const timing = timingLine(campaign, nowMs);
            return (
              <Link
                key={campaign.id}
                href={`/campaigns/detail?id=${campaign.id}`}
                className="glass-card group flex flex-col gap-4 rounded-2xl p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 sm:flex-row sm:items-center"
              >
                <div
                  className="hidden h-12 w-1 shrink-0 rounded-full sm:block"
                  style={{ backgroundColor: campaign.categoryInfo.accent }}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-ink transition-colors group-hover:text-white">
                      {campaign.title}
                    </h2>
                    <StatusBadge status={campaign.status} />
                  </div>
                  {campaign.description ? (
                    <p className="mt-1.5 text-sm text-muted">
                      {clampText(campaign.description, 120)}
                    </p>
                  ) : null}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <CategoryChip category={campaign.categoryInfo} />
                    <DiscountChip type={campaign.discountType} value={campaign.discountValue} />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-line/70 pt-3 sm:block sm:border-0 sm:pt-0 sm:text-right">
                  <div>
                    <p className="text-sm font-medium text-slate-200">
                      {formatDateRange(campaign.startsAt, campaign.endsAt)}
                    </p>
                    <p className={cx('mt-1 text-xs font-medium', timing.tone)}>{timing.label}</p>
                  </div>
                  <ChevronRight
                    aria-hidden="true"
                    className="h-5 w-5 shrink-0 text-faint transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-accent sm:ml-auto sm:mt-2"
                  />
                </div>
              </Link>
            );
          })}

          {nextCursor ? (
            <div className="flex justify-center pt-2">
              <Button variant="secondary" onClick={() => void loadMore()} loading={loadingMore}>
                {loadingMore ? 'Loading…' : 'Load more campaigns'}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
