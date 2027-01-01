import { describe, expect, it } from 'vitest';
import { buildTimeline, timelineAxis, type TimelineSource } from './timeline';

const NOW = Date.parse('2027-03-10T12:00:00.000Z');
const DAY = 86_400_000;
const iso = (days: number) => new Date(NOW + days * DAY).toISOString();

const campaigns: TimelineSource[] = [
  {
    id: 'active',
    title: 'Live campaign',
    status: 'active',
    startsAt: iso(-2),
    endsAt: iso(5),
  },
  {
    id: 'scheduled',
    title: 'Scheduled campaign',
    status: 'scheduled',
    startsAt: iso(3),
    endsAt: iso(20),
  },
  {
    id: 'ended',
    title: 'Ended campaign',
    status: 'ended',
    startsAt: iso(-10),
    endsAt: iso(-1),
  },
  {
    id: 'draft',
    title: 'Draft campaign',
    status: 'draft',
    startsAt: iso(1),
    endsAt: iso(4),
  },
];

describe('buildTimeline', () => {
  it('keeps only active and scheduled campaigns that intersect the window', () => {
    const items = buildTimeline(campaigns, NOW, 14);
    expect(items.map((item) => item.id)).toEqual(['active', 'scheduled']);
  });

  it('clamps bars to the start of the window', () => {
    const [active] = buildTimeline(campaigns, NOW, 14);
    expect(active?.leftPct).toBe(0);
    expect(active?.widthPct).toBeCloseTo((5 / 14) * 100, 5);
  });

  it('clamps bars to the end of the window', () => {
    const scheduled = buildTimeline(campaigns, NOW, 14).find((item) => item.id === 'scheduled');
    expect(scheduled?.leftPct).toBeCloseTo((3 / 14) * 100, 5);
    expect(scheduled?.widthPct).toBeCloseTo((11 / 14) * 100, 5);
  });

  it('drops campaigns fully outside the window and invalid dates', () => {
    const items = buildTimeline(
      [
        ...campaigns,
        {
          id: 'future',
          title: 'Far future',
          status: 'scheduled',
          startsAt: iso(20),
          endsAt: iso(25),
        },
        { id: 'bad', title: 'Broken', status: 'active', startsAt: 'nope', endsAt: 'nope' },
      ],
      NOW,
      14,
    );
    expect(items.map((item) => item.id)).toEqual(['active', 'scheduled']);
  });

  it('gives very short windows a minimum visible width', () => {
    const items = buildTimeline(
      [{ id: 'tiny', title: 'Tiny', status: 'active', startsAt: iso(7), endsAt: iso(7.01) }],
      NOW,
      14,
    );
    expect(items[0]?.widthPct).toBe(2.5);
    expect((items[0]?.leftPct ?? 0) + (items[0]?.widthPct ?? 0)).toBeLessThanOrEqual(100);
  });
});

describe('timelineAxis', () => {
  it('returns eight evenly spaced marks ending at the window end', () => {
    const axis = timelineAxis(NOW, 14);
    expect(axis).toHaveLength(8);
    expect(axis[0]?.offsetDays).toBe(0);
    expect(axis[7]?.offsetDays).toBe(14);
    expect(axis[1]?.iso).toBe(iso(2));
  });
});
