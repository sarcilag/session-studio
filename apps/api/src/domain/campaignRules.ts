import {
  PROBLEM_TYPES,
  STATUS_LABELS,
  type Campaign,
  type CampaignAction,
  type CampaignEventType,
  type CampaignStatus,
} from '@mcp/shared';
import { problem } from '../errors';

export interface TransitionPlan {
  toStatus: CampaignStatus;
  eventType: CampaignEventType;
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
export function planTransition(
  campaign: Campaign,
  action: CampaignAction,
  now: Date,
): TransitionPlan {
  const { status } = campaign;
  const starts = new Date(campaign.startsAt);
  const ends = new Date(campaign.endsAt);

  switch (action) {
    case 'schedule': {
      if (status !== 'draft') {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Campaign cannot be scheduled',
          `Only draft campaigns can be scheduled (this campaign is ${status}).`,
        );
      }
      if (ends.getTime() <= now.getTime()) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Campaign window has already ended',
          'This campaign window has already ended. Update the dates before scheduling.',
        );
      }
      if (starts.getTime() <= now.getTime()) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Start date must be in the future',
          'Start date must be in the future to schedule. Publish the campaign now instead, or move the start date forward.',
        );
      }
      return { toStatus: 'scheduled', eventType: 'scheduled', note: 'Scheduled by operator' };
    }

    case 'publish': {
      if (status !== 'draft') {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Campaign cannot be published',
          `Only draft campaigns can be published (this campaign is ${status}).`,
        );
      }
      if (ends.getTime() <= now.getTime()) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Campaign window has already ended',
          'This campaign window has already ended. Update the dates before publishing.',
        );
      }
      if (starts.getTime() > now.getTime()) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Campaign starts in the future',
          'This campaign starts in the future. Schedule it instead, or move the start date to now or earlier.',
        );
      }
      return { toStatus: 'active', eventType: 'published', note: 'Published by operator' };
    }

    case 'unschedule': {
      if (status !== 'scheduled') {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Campaign cannot be moved to draft',
          `Only scheduled campaigns can be moved back to draft (this campaign is ${status}).`,
        );
      }
      return { toStatus: 'draft', eventType: 'unscheduled', note: 'Returned to draft for editing' };
    }

    case 'end': {
      if (status !== 'active') {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Campaign cannot be ended',
          `Only live campaigns can be ended (this campaign is ${status}).`,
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
          'Campaign cannot be cancelled',
          `Only drafts or scheduled campaigns can be cancelled (this campaign is ${status}). Use "End campaign" to stop a live campaign.`,
        );
      }
      return { toStatus: 'cancelled', eventType: 'cancelled', note: 'Cancelled before launch' };
    }
  }
}

export function needsOverlapCheck(action: CampaignAction): boolean {
  return action === 'schedule' || action === 'publish';
}

export function assertEditableDraft(campaign: Campaign): void {
  if (campaign.status === 'draft') return;
  if (campaign.status === 'scheduled') {
    throw problem(
      409,
      PROBLEM_TYPES.stateConflict,
      'Campaign is locked while scheduled',
      'Scheduled campaigns are locked. Move the campaign back to draft to edit it.',
    );
  }
  if (campaign.status === 'active') {
    throw problem(
      409,
      PROBLEM_TYPES.stateConflict,
      'Live campaigns cannot be edited',
      'Live campaigns cannot be edited. End the campaign and create a new one instead.',
    );
  }
  throw problem(
    409,
    PROBLEM_TYPES.stateConflict,
    'Campaign is read-only',
    `${STATUS_LABELS[campaign.status]} campaigns are read-only and cannot be edited.`,
  );
}
