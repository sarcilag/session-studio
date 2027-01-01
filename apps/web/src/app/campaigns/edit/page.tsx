'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, LockKeyhole } from 'lucide-react';
import { STATUS_LABELS, type CampaignViewDetailResponse } from '@mcp/shared';
import { CampaignWizard } from '@/components/campaigns/CampaignWizard';
import { Button, buttonStyles } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Badge';
import { ProblemBanner, Skeleton } from '@/components/ui/States';
import { apiFetch, isAbortError, type ApiClientError } from '@/lib/api';
import { useApp } from '@/providers/AppProvider';

function EditCampaignContent() {
  const searchParams = useSearchParams();
  const id = searchParams.get('id') ?? '';
  const { merchantId } = useApp();
  const [detail, setDetail] = useState<CampaignViewDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ status: number; title: string; detail: string } | null>(
    null,
  );
  const [retryTick, setRetryTick] = useState(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!merchantId || !id) return;
      try {
        setLoading(true);
        setError(null);
        const response = await apiFetch<CampaignViewDetailResponse>(
          `/api/v1/campaigns/${encodeURIComponent(id)}`,
          { merchantId, signal },
        );
        setDetail(response);
      } catch (caught) {
        if (isAbortError(caught)) return;
        const apiError = caught as ApiClientError;
        setError({
          status: apiError.problem?.status ?? 0,
          title: apiError.problem?.title ?? 'Something went wrong',
          detail: apiError.problem?.detail ?? 'We could not load this campaign.',
        });
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [id, merchantId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, retryTick]);

  if (loading && !detail) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading campaign">
        <Skeleton className="h-5 w-36 rounded-lg" />
        <Skeleton className="h-14 w-72 rounded-2xl" />
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
          <Skeleton className="h-96 w-full rounded-3xl" />
          <Skeleton className="h-72 w-full rounded-3xl" />
        </div>
      </div>
    );
  }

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

  const { campaign } = detail;

  if (campaign.status !== 'draft') {
    return (
      <div className="space-y-5">
        <Link
          href={`/campaigns/detail?id=${campaign.id}`}
          className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Back to campaign
        </Link>
        <div className="glass-card mx-auto max-w-lg rounded-3xl p-8 text-center">
          <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-300/20 bg-amber-400/10 text-amber-200">
            <LockKeyhole aria-hidden="true" className="h-5 w-5" />
          </span>
          <div className="mb-2 flex items-center justify-center gap-2">
            <h1 className="text-xl font-semibold text-ink">This campaign is locked</h1>
            <StatusBadge status={campaign.status} />
          </div>
          <p className="mx-auto max-w-md text-sm leading-relaxed text-muted">
            {campaign.status === 'scheduled'
              ? 'Scheduled campaigns are locked while they wait for their start date. Move it back to draft first if you need to make changes.'
              : `${STATUS_LABELS[campaign.status]} campaigns are read-only. Create a new campaign to run another offer.`}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Link href={`/campaigns/detail?id=${campaign.id}`} className={buttonStyles('primary')}>
              Back to campaign
            </Link>
            <Button variant="secondary" onClick={() => void load()}>
              Refresh
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <CampaignWizard mode="edit" campaign={campaign} />;
}

export default function EditCampaignPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6" aria-busy="true" aria-label="Loading campaign">
          <Skeleton className="h-5 w-36 rounded-lg" />
          <Skeleton className="h-64 w-full rounded-3xl" />
        </div>
      }
    >
      <EditCampaignContent />
    </Suspense>
  );
}
