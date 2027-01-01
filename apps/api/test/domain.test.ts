import { describe, expect, it } from 'vitest';
import { PROBLEM_TYPES, createSessionRequestSchema, type Session } from '@mcp/shared';
import {
  assertEditableDraft,
  needsOverlapCheck,
  planTransition,
  windowsOverlap,
} from '../src/domain/sessionRules';
import { ApiProblem } from '../src/errors';

const NOW = new Date('2027-03-10T12:00:00.000Z');

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    workspaceId: 'northstar',
    title: 'Test session',
    description: null,
    track: 'data',
    capacity: 25,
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
    const draft = session({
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
    const draft = session({
      startsAt: '2027-03-10T10:00:00.000Z',
      endsAt: '2027-03-20T10:00:00.000Z',
    });
    expect(() => planTransition(draft, 'schedule', NOW)).toThrowError(ApiProblem);
    try {
      planTransition(draft, 'schedule', NOW);
    } catch (error) {
      expect((error as ApiProblem).problem.status).toBe(409);
      expect((error as ApiProblem).problem.type).toBe(PROBLEM_TYPES.stateConflict);
      expect((error as ApiProblem).problem.detail).toMatch(/Publish the session now/);
    }
  });

  it('publishes a draft whose window contains now', () => {
    expect(planTransition(session(), 'publish', NOW)).toMatchObject({
      toStatus: 'active',
      eventType: 'published',
    });
  });

  it('refuses to publish a draft whose window starts in the future', () => {
    const draft = session({
      startsAt: '2027-03-12T10:00:00.000Z',
      endsAt: '2027-03-20T10:00:00.000Z',
    });
    expect(() => planTransition(draft, 'publish', NOW)).toThrowError(/starts in the future/i);
  });

  it('refuses to publish a draft whose window already ended', () => {
    const draft = session({
      startsAt: '2027-03-01T10:00:00.000Z',
      endsAt: '2027-03-05T10:00:00.000Z',
    });
    expect(() => planTransition(draft, 'publish', NOW)).toThrowError(/already ended/i);
  });

  it('moves a scheduled session back to draft', () => {
    const scheduled = session({
      status: 'scheduled',
      startsAt: '2027-03-12T10:00:00.000Z',
      endsAt: '2027-03-20T10:00:00.000Z',
    });
    expect(planTransition(scheduled, 'unschedule', NOW)).toMatchObject({
      toStatus: 'draft',
      eventType: 'unscheduled',
    });
  });

  it('ends a live session and stamps endedAt', () => {
    const active = session({ status: 'active' });
    expect(planTransition(active, 'end', NOW)).toMatchObject({
      toStatus: 'ended',
      eventType: 'ended',
      endedAt: NOW.toISOString(),
    });
  });

  it('allows cancelling drafts and scheduled sessions only', () => {
    expect(planTransition(session(), 'cancel', NOW).toStatus).toBe('cancelled');
    expect(planTransition(session({ status: 'scheduled' }), 'cancel', NOW).toStatus).toBe(
      'cancelled',
    );
    expect(() => planTransition(session({ status: 'active' }), 'cancel', NOW)).toThrowError(
      /End session/,
    );
    expect(() => planTransition(session({ status: 'ended' }), 'cancel', NOW)).toThrowError(
      ApiProblem,
    );
  });

  it('rejects every action on terminal sessions', () => {
    for (const action of ['schedule', 'publish', 'unschedule', 'end', 'cancel'] as const) {
      expect(() => planTransition(session({ status: 'ended' }), action, NOW)).toThrowError(
        ApiProblem,
      );
    }
  });
});

describe('assertEditableDraft', () => {
  it('accepts drafts and rejects every other status with 409', () => {
    expect(() => assertEditableDraft(session({ status: 'draft' }))).not.toThrow();
    for (const status of ['scheduled', 'active', 'ended', 'cancelled'] as const) {
      try {
        assertEditableDraft(session({ status }));
        throw new Error('expected assertEditableDraft to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiProblem);
        expect((error as ApiProblem).problem.status).toBe(409);
      }
    }
  });
});

describe('shared session schema', () => {
  const valid = {
    title: 'Spring SQL Workshop',
    description: 'Hands-on queries',
    track: 'data',
    capacity: 25,
    startsAt: '2027-03-12T10:00:00.000Z',
    endsAt: '2027-03-20T10:00:00.000Z',
  };

  it('accepts a valid body and defaults intent to draft', () => {
    const parsed = createSessionRequestSchema.parse(valid);
    expect(parsed.intent).toBe('draft');
    expect(parsed.description).toBe('Hands-on queries');
    expect(parsed.capacity).toBe(25);
  });

  it('turns empty notes into null', () => {
    const parsed = createSessionRequestSchema.parse({ ...valid, description: '   ' });
    expect(parsed.description).toBeNull();
  });

  it('rejects capacities outside 1..500', () => {
    const tooSmall = createSessionRequestSchema.safeParse({ ...valid, capacity: 0 });
    expect(tooSmall.success).toBe(false);
    if (!tooSmall.success) {
      expect(tooSmall.error.issues[0]?.path).toEqual(['capacity']);
      expect(tooSmall.error.issues[0]?.message).toMatch(/between 1 and 500/);
    }
    expect(createSessionRequestSchema.safeParse({ ...valid, capacity: 501 }).success).toBe(false);
  });

  it('rejects non-integer capacities', () => {
    const result = createSessionRequestSchema.safeParse({ ...valid, capacity: 12.5 });
    expect(result.success).toBe(false);
  });

  it('rejects windows that end before they start', () => {
    const result = createSessionRequestSchema.safeParse({
      ...valid,
      endsAt: '2027-03-11T10:00:00.000Z',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['endsAt']);
    }
  });

  it('rejects windows longer than 120 days', () => {
    const result = createSessionRequestSchema.safeParse({
      ...valid,
      startsAt: '2027-01-01T00:00:00.000Z',
      endsAt: '2027-06-01T00:00:00.000Z',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toMatch(/120 days/);
    }
  });

  it('rejects unknown tracks and intents', () => {
    expect(createSessionRequestSchema.safeParse({ ...valid, track: 'marketing' }).success).toBe(
      false,
    );
    expect(createSessionRequestSchema.safeParse({ ...valid, intent: 'delete' }).success).toBe(
      false,
    );
  });

  it('requires ISO UTC timestamps', () => {
    const result = createSessionRequestSchema.safeParse({
      ...valid,
      startsAt: '2027-03-12 10:00',
    });
    expect(result.success).toBe(false);
  });
});
