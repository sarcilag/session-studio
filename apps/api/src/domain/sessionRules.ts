import {
  PROBLEM_TYPES,
  STATUS_LABELS,
  type Session,
  type SessionAction,
  type SessionEventType,
  type SessionStatus,
} from '@mcp/shared';
import { problem } from '../errors';

export interface TransitionPlan {
  toStatus: SessionStatus;
  eventType: SessionEventType;
  endedAt?: string;
  note?: string;
}

/** Half-open interval overlap: [aStart, aEnd) intersects [bStart, bEnd). */
export function windowsOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/**
 * Pure lifecycle rules. Any illegal transition throws an ApiProblem (409)
 * explaining exactly why, so the same message is shown in the UI and tests.
 */
export function planTransition(session: Session, action: SessionAction, now: Date): TransitionPlan {
  const { status } = session;
  const starts = new Date(session.startsAt);
  const ends = new Date(session.endsAt);

  switch (action) {
    case 'schedule': {
      if (status !== 'draft') {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Session cannot be scheduled',
          `Only draft sessions can be scheduled (this session is ${status}).`,
        );
      }
      if (ends.getTime() <= now.getTime()) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Session window has already ended',
          'This session window has already ended. Update the dates before scheduling.',
        );
      }
      if (starts.getTime() <= now.getTime()) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Start date must be in the future',
          'Start date must be in the future to schedule. Publish the session now instead, or move the start date forward.',
        );
      }
      return { toStatus: 'scheduled', eventType: 'scheduled', note: 'Scheduled by operator' };
    }

    case 'publish': {
      if (status !== 'draft') {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Session cannot be published',
          `Only draft sessions can be published (this session is ${status}).`,
        );
      }
      if (ends.getTime() <= now.getTime()) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Session window has already ended',
          'This session window has already ended. Update the dates before publishing.',
        );
      }
      if (starts.getTime() > now.getTime()) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Session starts in the future',
          'This session starts in the future. Schedule it instead, or move the start date to now or earlier.',
        );
      }
      return { toStatus: 'active', eventType: 'published', note: 'Published by operator' };
    }

    case 'unschedule': {
      if (status !== 'scheduled') {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Session cannot be moved to draft',
          `Only scheduled sessions can be moved back to draft (this session is ${status}).`,
        );
      }
      return { toStatus: 'draft', eventType: 'unscheduled', note: 'Returned to draft for editing' };
    }

    case 'end': {
      if (status !== 'active') {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Session cannot be ended',
          `Only live sessions can be ended (this session is ${status}).`,
        );
      }
      return {
        toStatus: 'ended',
        eventType: 'ended',
        endedAt: now.toISOString(),
        note: 'Ended early by operator',
      };
    }

    case 'cancel': {
      if (status !== 'draft' && status !== 'scheduled') {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Session cannot be cancelled',
          `Only drafts or scheduled sessions can be cancelled (this session is ${status}). Use "End session" to stop a live session.`,
        );
      }
      return { toStatus: 'cancelled', eventType: 'cancelled', note: 'Cancelled before launch' };
    }
  }
}

export function needsOverlapCheck(action: SessionAction): boolean {
  return action === 'schedule' || action === 'publish';
}

export function assertEditableDraft(session: Session): void {
  if (session.status === 'draft') return;
  if (session.status === 'scheduled') {
    throw problem(
      409,
      PROBLEM_TYPES.stateConflict,
      'Session is locked while scheduled',
      'Scheduled sessions are locked. Move the session back to draft to edit it.',
    );
  }
  if (session.status === 'active') {
    throw problem(
      409,
      PROBLEM_TYPES.stateConflict,
      'Live sessions cannot be edited',
      'Live sessions cannot be edited. End the session and create a new one instead.',
    );
  }
  throw problem(
    409,
    PROBLEM_TYPES.stateConflict,
    'Session is read-only',
    `${STATUS_LABELS[session.status]} sessions are read-only and cannot be edited.`,
  );
}
