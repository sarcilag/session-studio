import { describe, expect, it } from 'vitest';
import { PROBLEM_TYPES, createCampaignRequestSchema, type Campaign } from '@mcp/shared';
import {
  assertEditableDraft,
  needsOverlapCheck,
  planTransition,
  windowsOverlap,
} from '../src/domain/campaignRules';
import { ApiProblem } from '../src/errors';

const NOW = new Date('2027-03-10T12:00:00.000Z');

function campaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    merchantId: 'lumen',
    title: 'Test campaign',
    description: null,
    category: 'electronics',
    discountType: 'percentage',
    discountValue: 10,
    startsAt: '2027-03-10T10:00:00.000Z',
    endsAt: '2027-03-20T10:00:00.000Z',
    status: 'draft',
    createdAt: '2027-03-01T10:00:00.000Z',
    updatedAt: '2027-03-01T10:00:00.000Z',
    endedAt: null,
    ...overrides,
  };
}

describe('windowsOverlap', () => {
  const d = (iso: string) => new Date(iso);

  it('detects partially overlapping windows', () => {
    expect(
      windowsOverlap(
        d('2027-03-01T00:00:00Z'),
        d('2027-03-10T00:00:00Z'),
        d('2027-03-05T00:00:00Z'),
        d('2027-03-15T00:00:00Z'),
      ),
    ).toBe(true);
  });

  it('treats touching windows as non-overlapping (half-open intervals)', () => {
    expect(
      windowsOverlap(
        d('2027-03-01T00:00:00Z'),
        d('2027-03-10T00:00:00Z'),
        d('2027-03-10T00:00:00Z'),
        d('2027-03-15T00:00:00Z'),
      ),
    ).toBe(false);
  });

  it('returns false for disjoint windows', () => {
    expect(
      windowsOverlap(
        d('2027-03-01T00:00:00Z'),
        d('2027-03-05T00:00:00Z'),
        d('2027-03-10T00:00:00Z'),
        d('2027-03-15T00:00:00Z'),
      ),
    ).toBe(false);
  });
});

describe('planTransition', () => {
  it('schedules a draft whose window starts in the future', () => {
    const draft = campaign({
      startsAt: '2027-03-12T10:00:00.000Z',
      endsAt: '2027-03-20T10:00:00.000Z',
    });
    expect(planTransition(draft, 'schedule', NOW)).toMatchObject({
      toStatus: 'scheduled',
      eventType: 'scheduled',
    });
    expect(needsOverlapCheck('schedule')).toBe(true);
  });

  it('refuses to schedule a draft whose start date is already in the past', () => {
    const draft = campaign({
      startsAt: '2027-03-10T10:00:00.000Z',
      endsAt: '2027-03-20T10:00:00.000Z',
    });
    expect(() => planTransition(draft, 'schedule', NOW)).toThrowError(ApiProblem);
    try {
      planTransition(draft, 'schedule', NOW);
    } catch (error) {
      expect((error as ApiProblem).problem.status).toBe(409);
      expect((error as ApiProblem).problem.type).toBe(PROBLEM_TYPES.stateConflict);
      expect((error as ApiProblem).problem.detail).toMatch(/Publish the campaign now/);
    }
  });

  it('publishes a draft whose window contains now', () => {
    expect(planTransition(campaign(), 'publish', NOW)).toMatchObject({
      toStatus: 'active',
      eventType: 'published',
    });
  });

  it('refuses to publish a draft whose window starts in the future', () => {
    const draft = campaign({
      startsAt: '2027-03-12T10:00:00.000Z',
      endsAt: '2027-03-20T10:00:00.000Z',
    });
    expect(() => planTransition(draft, 'publish', NOW)).toThrowError(/starts in the future/i);
  });

  it('refuses to publish a draft whose window already ended', () => {
    const draft = campaign({
      startsAt: '2027-03-01T10:00:00.000Z',
      endsAt: '2027-03-05T10:00:00.000Z',
    });
    expect(() => planTransition(draft, 'publish', NOW)).toThrowError(/already ended/i);
  });

  it('moves a scheduled campaign back to draft', () => {
    const scheduled = campaign({
      status: 'scheduled',
      startsAt: '2027-03-12T10:00:00.000Z',
      endsAt: '2027-03-20T10:00:00.000Z',
    });
    expect(planTransition(scheduled, 'unschedule', NOW)).toMatchObject({
      toStatus: 'draft',
      eventType: 'unscheduled',
    });
  });

  it('ends a live campaign and stamps endedAt', () => {
    const active = campaign({ status: 'active' });
    expect(planTransition(active, 'end', NOW)).toMatchObject({
      toStatus: 'ended',
      eventType: 'ended',
      endedAt: NOW.toISOString(),
    });
  });

  it('allows cancelling drafts and scheduled campaigns only', () => {
    expect(planTransition(campaign(), 'cancel', NOW).toStatus).toBe('cancelled');
    expect(planTransition(campaign({ status: 'scheduled' }), 'cancel', NOW).toStatus).toBe(
      'cancelled',
    );
    expect(() => planTransition(campaign({ status: 'active' }), 'cancel', NOW)).toThrowError(
      /End campaign/,
    );
    expect(() => planTransition(campaign({ status: 'ended' }), 'cancel', NOW)).toThrowError(
      ApiProblem,
    );
  });

  it('rejects every action on terminal campaigns', () => {
    for (const action of ['schedule', 'publish', 'unschedule', 'end', 'cancel'] as const) {
      expect(() => planTransition(campaign({ status: 'ended' }), action, NOW)).toThrowError(
        ApiProblem,
      );
    }
  });
});

describe('assertEditableDraft', () => {
  it('accepts drafts and rejects every other status with 409', () => {
    expect(() => assertEditableDraft(campaign({ status: 'draft' }))).not.toThrow();
    for (const status of ['scheduled', 'active', 'ended', 'cancelled'] as const) {
      try {
        assertEditableDraft(campaign({ status }));
        throw new Error('expected assertEditableDraft to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiProblem);
        expect((error as ApiProblem).problem.status).toBe(409);
      }
    }
  });
});

describe('shared campaign schema', () => {
  const valid = {
    title: 'Spring Audio Sale',
    description: '20% off audio',
    category: 'electronics',
    discountType: 'percentage',
    discountValue: 20,
    startsAt: '2027-03-12T10:00:00.000Z',
    endsAt: '2027-03-20T10:00:00.000Z',
  };

  it('accepts a valid body and defaults intent to draft', () => {
    const parsed = createCampaignRequestSchema.parse(valid);
    expect(parsed.intent).toBe('draft');
    expect(parsed.description).toBe('20% off audio');
  });

  it('turns empty notes into null', () => {
    const parsed = createCampaignRequestSchema.parse({ ...valid, description: '   ' });
    expect(parsed.description).toBeNull();
  });

  it('rejects out-of-range percentages', () => {
    const result = createCampaignRequestSchema.safeParse({ ...valid, discountValue: 91 });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['discountValue']);
      expect(result.error.issues[0]?.message).toMatch(/between 1 and 90/);
    }
  });

  it('rejects non-integer percentages', () => {
    const result = createCampaignRequestSchema.safeParse({ ...valid, discountValue: 12.5 });
    expect(result.success).toBe(false);
  });

  it('validates fixed amounts in cents', () => {
    const tooSmall = createCampaignRequestSchema.safeParse({
      ...valid,
      discountType: 'fixed',
      discountValue: 50,
    });
    expect(tooSmall.success).toBe(false);
    const ok = createCampaignRequestSchema.safeParse({
      ...valid,
      discountType: 'fixed',
      discountValue: 2500,
    });
    expect(ok.success).toBe(true);
  });

  it('rejects windows that end before they start', () => {
    const result = createCampaignRequestSchema.safeParse({
      ...valid,
      endsAt: '2027-03-11T10:00:00.000Z',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['endsAt']);
    }
  });

  it('rejects windows longer than 120 days', () => {
    const result = createCampaignRequestSchema.safeParse({
      ...valid,
      startsAt: '2027-01-01T00:00:00.000Z',
      endsAt: '2027-06-01T00:00:00.000Z',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toMatch(/120 days/);
    }
  });

  it('rejects unknown categories and intents', () => {
    expect(createCampaignRequestSchema.safeParse({ ...valid, category: 'toys' }).success).toBe(
      false,
    );
    expect(createCampaignRequestSchema.safeParse({ ...valid, intent: 'delete' }).success).toBe(
      false,
    );
  });

  it('requires ISO UTC timestamps', () => {
    const result = createCampaignRequestSchema.safeParse({
      ...valid,
      startsAt: '2027-03-12 10:00',
    });
    expect(result.success).toBe(false);
  });
});
