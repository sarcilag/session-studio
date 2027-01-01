const DAY_MS = 86_400_000;

export interface TimelineSource {
  id: string;
  title: string;
  status: string;
  startsAt: string;
  endsAt: string;
}

export interface TimelineItem {
  id: string;
  title: string;
  status: 'active' | 'scheduled';
  leftPct: number;
  widthPct: number;
  startsAt: string;
  endsAt: string;
}

/**
 * Projects live and scheduled campaigns onto a [now, now + days) strip.
 * Items outside the window are dropped; partially visible items are clamped.
 */
export function buildTimeline(
  campaigns: TimelineSource[],
  nowMs: number,
  days = 14,
): TimelineItem[] {
  const windowEnd = nowMs + days * DAY_MS;
  const span = windowEnd - nowMs;

  return campaigns.flatMap((campaign) => {
    if (campaign.status !== 'active' && campaign.status !== 'scheduled') return [];
    const starts = new Date(campaign.startsAt).getTime();
    const ends = new Date(campaign.endsAt).getTime();
    if (Number.isNaN(starts) || Number.isNaN(ends)) return [];
    const clippedStart = Math.max(starts, nowMs);
    const clippedEnd = Math.min(ends, windowEnd);
    if (clippedEnd <= clippedStart) return [];

    const leftPct = ((clippedStart - nowMs) / span) * 100;
    const rawWidth = ((clippedEnd - clippedStart) / span) * 100;
    const widthPct = Math.min(100 - leftPct, Math.max(rawWidth, 2.5));
    return [
      {
        id: campaign.id,
        title: campaign.title,
        status: campaign.status,
        leftPct,
        widthPct,
        startsAt: campaign.startsAt,
        endsAt: campaign.endsAt,
      },
    ];
  });
}

export function timelineAxis(nowMs: number, days = 14): Array<{ iso: string; offsetDays: number }> {
  const offsets = [0, 2, 4, 6, 8, 10, 12, days];
  return offsets.map((offsetDays) => ({
    iso: new Date(nowMs + offsetDays * DAY_MS).toISOString(),
    offsetDays: Math.min(offsetDays, days),
  }));
}
