import { z } from 'zod';
import {
  SESSION_ACTIONS,
  SESSION_EVENT_TYPES,
  SESSION_STATUSES,
  CREATE_INTENTS,
  LIMITS,
  TRACK_IDS,
} from './constants';

const isoDateTimeSchema = z
  .string()
  .refine(
    (value) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value) &&
      !Number.isNaN(Date.parse(value)),
    { message: 'Must be an ISO 8601 UTC timestamp (for example 2027-02-01T09:00:00.000Z)' },
  );

const descriptionField = z
  .string()
  .trim()
  .max(LIMITS.descriptionMax, `Notes must be ${LIMITS.descriptionMax} characters or fewer`)
  .nullish()
  .transform((value) => (value ? value : null));

const sessionBaseSchema = z.object({
  title: z
    .string()
    .trim()
    .min(LIMITS.titleMin, `Title must be at least ${LIMITS.titleMin} characters`)
    .max(LIMITS.titleMax, `Title must be ${LIMITS.titleMax} characters or fewer`),
  description: descriptionField,
  track: z.enum(TRACK_IDS, { message: 'Choose a track from the list' }),
  capacity: z.number({ message: 'Enter a seat capacity' }),
  startsAt: isoDateTimeSchema,
  endsAt: isoDateTimeSchema,
});

export interface CrossFieldIssue {
  path: Array<string | number>;
  message: string;
}

/**
 * Cross-field rules (capacity range, date ordering, maximum window). It accepts
 * partial input so the API can report these issues together with regular field
 * errors in a single 422 response.
 */
export function refineSessionIssues(data: {
  capacity?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
}): CrossFieldIssue[] {
  const issues: CrossFieldIssue[] = [];
  const { capacity, startsAt, endsAt } = data;

  if (typeof capacity === 'number' && Number.isFinite(capacity)) {
    if (!Number.isInteger(capacity)) {
      issues.push({ path: ['capacity'], message: 'Seats must be a whole number' });
    } else if (capacity < LIMITS.capacityMin || capacity > LIMITS.capacityMax) {
      issues.push({
        path: ['capacity'],
        message: `Capacity must be between ${LIMITS.capacityMin} and ${LIMITS.capacityMax} seats`,
      });
    }
  }

  if (typeof startsAt === 'string' && typeof endsAt === 'string') {
    const starts = Date.parse(startsAt);
    const ends = Date.parse(endsAt);
    if (!Number.isNaN(starts) && !Number.isNaN(ends)) {
      if (ends <= starts) {
        issues.push({
          path: ['endsAt'],
          message: 'End date must be after the start date',
        });
      } else if ((ends - starts) / 86_400_000 > LIMITS.maxWindowDays) {
        issues.push({
          path: ['endsAt'],
          message: `Sessions can run for at most ${LIMITS.maxWindowDays} days`,
        });
      }
    }
  }

  return issues;
}

type SessionRefinementContext = {
  addIssue(issue: { code: 'custom'; path: Array<string | number>; message: string }): void;
};

function refineSessionFields(
  data: z.infer<typeof sessionBaseSchema>,
  ctx: SessionRefinementContext,
) {
  for (const issue of refineSessionIssues(data)) {
    ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }
}

/** Fields accepted by PATCH /sessions/:id (full replacement of the editable draft fields). */
export const sessionFieldsSchema = sessionBaseSchema.superRefine(refineSessionFields);

/** Body accepted by POST /sessions. `intent` lets a draft be created and scheduled/published atomically. */
export const createSessionRequestSchema = sessionBaseSchema
  .extend({
    intent: z.enum(CREATE_INTENTS).default('draft'),
  })
  .superRefine(refineSessionFields);

export const sessionStatusSchema = z.enum(SESSION_STATUSES);

export const sessionActionRequestSchema = z.object({
  action: z.enum(SESSION_ACTIONS, { message: 'Unknown session action' }),
});

export const listSessionsQuerySchema = z.object({
  status: sessionStatusSchema.optional(),
  track: z.enum(TRACK_IDS).optional(),
  q: z.string().trim().max(LIMITS.searchMax).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault),
});

export type SessionFields = z.infer<typeof sessionBaseSchema>;
export type CreateSessionRequest = z.output<typeof createSessionRequestSchema>;
export type CreateSessionRequestInput = z.input<typeof createSessionRequestSchema>;
export type ListSessionsQuery = z.output<typeof listSessionsQuerySchema>;

export const sessionSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  track: z.enum(TRACK_IDS),
  capacity: z.number().int(),
  startsAt: z.string(),
  endsAt: z.string(),
  status: sessionStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type Session = z.infer<typeof sessionSchema>;

export const sessionEventSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  type: z.enum(SESSION_EVENT_TYPES),
  fromStatus: sessionStatusSchema.nullable(),
  toStatus: sessionStatusSchema.nullable(),
  actor: z.string(),
  note: z.string().nullable(),
  createdAt: z.string(),
});
export type SessionEvent = z.infer<typeof sessionEventSchema>;

export const sessionSummarySchema = z.object({
  total: z.number().int(),
  byStatus: z.record(sessionStatusSchema, z.number().int()),
});
export type SessionSummary = z.infer<typeof sessionSummarySchema>;

export const sessionListResponseSchema = z.object({
  items: z.array(sessionSchema),
  nextCursor: z.string().nullable(),
});
export type SessionListResponse = z.infer<typeof sessionListResponseSchema>;

export const sessionDetailResponseSchema = z.object({
  session: sessionSchema,
  events: z.array(sessionEventSchema),
});
export type SessionDetailResponse = z.infer<typeof sessionDetailResponseSchema>;

export const sessionMutationResponseSchema = z.object({
  session: sessionSchema,
});
export type SessionMutationResponse = z.infer<typeof sessionMutationResponseSchema>;

// ── RFC 9457 Problem Details ────────────────────────────────────────────────

export const fieldErrorSchema = z.object({
  path: z.string(),
  message: z.string(),
  code: z.string().optional(),
});
export type FieldError = z.infer<typeof fieldErrorSchema>;

export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
  requestId: z.string().optional(),
  errors: z.array(fieldErrorSchema).optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

// ── BFF view models (UI-ready shapes) ───────────────────────────────────────

export const trackInfoSchema = z.object({
  id: z.enum(TRACK_IDS),
  label: z.string(),
  description: z.string(),
  accent: z.string(),
});
export type TrackInfoPayload = z.infer<typeof trackInfoSchema>;

export const workspacePublicSchema = z.object({
  id: z.string(),
  name: z.string(),
  tagline: z.string(),
  initials: z.string(),
  accent: z.string(),
  operator: z.object({ name: z.string(), role: z.string() }),
});
export type WorkspacePublic = z.infer<typeof workspacePublicSchema>;

export const featureFlagsSchema = z.object({
  scheduling: z.boolean(),
});
export type FeatureFlags = z.infer<typeof featureFlagsSchema>;

export const responseMetaSchema = z.object({
  generatedAt: z.string(),
  degraded: z.array(z.string()),
});
export type ResponseMeta = z.infer<typeof responseMetaSchema>;

export const sessionViewSchema = sessionSchema.extend({
  trackInfo: trackInfoSchema,
});
export type SessionView = z.infer<typeof sessionViewSchema>;

export const workspacesResponseSchema = z.object({
  workspaces: z.array(workspacePublicSchema),
});
export type WorkspacesResponse = z.infer<typeof workspacesResponseSchema>;

export const workspaceContextResponseSchema = z.object({
  workspace: workspacePublicSchema,
  tracks: z.array(trackInfoSchema),
  features: featureFlagsSchema,
  meta: responseMetaSchema,
});
export type WorkspaceContextResponse = z.infer<typeof workspaceContextResponseSchema>;

export const dashboardResponseSchema = z.object({
  workspace: workspacePublicSchema,
  tracks: z.array(trackInfoSchema),
  features: featureFlagsSchema,
  summary: sessionSummarySchema,
  live: z.array(sessionViewSchema),
  upcoming: z.array(sessionViewSchema),
  meta: responseMetaSchema,
});
export type DashboardResponse = z.infer<typeof dashboardResponseSchema>;

export const sessionViewListResponseSchema = z.object({
  items: z.array(sessionViewSchema),
  nextCursor: z.string().nullable(),
  meta: responseMetaSchema,
});
export type SessionViewListResponse = z.infer<typeof sessionViewListResponseSchema>;

export const sessionViewDetailResponseSchema = z.object({
  session: sessionViewSchema,
  events: z.array(sessionEventSchema),
  meta: responseMetaSchema,
});
export type SessionViewDetailResponse = z.infer<typeof sessionViewDetailResponseSchema>;

export const publicScheduleResponseSchema = z.object({
  workspace: workspacePublicSchema,
  tracks: z.array(trackInfoSchema),
  sessions: z.array(sessionViewSchema),
  meta: responseMetaSchema,
});
export type PublicScheduleResponse = z.infer<typeof publicScheduleResponseSchema>;
