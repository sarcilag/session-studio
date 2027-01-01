import { Suspense } from 'react';
import { SessionsView } from '@/components/sessions/SessionsView';
import { Skeleton } from '@/components/ui/States';

export const metadata = { title: 'Sessions' };

export default function SessionsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4" aria-busy="true" aria-label="Loading sessions">
          <Skeleton className="h-16 w-64 rounded-2xl" />
          <Skeleton className="h-28 w-full rounded-3xl" />
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-28 w-full rounded-2xl" />
        </div>
      }
    >
      <SessionsView />
    </Suspense>
  );
}
