import { Suspense } from 'react';
import { CampaignsView } from '@/components/campaigns/CampaignsView';
import { Skeleton } from '@/components/ui/States';

export const metadata = { title: 'Campaigns' };

export default function CampaignsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4" aria-busy="true" aria-label="Loading campaigns">
          <Skeleton className="h-16 w-64 rounded-2xl" />
          <Skeleton className="h-28 w-full rounded-3xl" />
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-28 w-full rounded-2xl" />
        </div>
      }
    >
      <CampaignsView />
    </Suspense>
  );
}
