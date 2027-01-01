import { z } from 'zod';
import {
  CAMPAIGN_ACTIONS,
  CAMPAIGN_EVENT_TYPES,
  CAMPAIGN_STATUSES,
  CATEGORY_IDS,
  CREATE_INTENTS,
  DISCOUNT_TYPES,
  LIMITS,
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

const campaignBaseSchema = z.object({
  title: z
    .string()
    .trim()
    .min(LIMITS.titleMin, `Title must be at least ${LIMITS.titleMin} characters`)
    .max(LIMITS.titleMax, `Title must be ${LIMITS.titleMax} characters or fewer`),
  description: descriptionField,
  category: z.enum(CATEGORY_IDS, { message: 'Choose a category from the list' }),
  discountType: z.enum(DISCOUNT_TYPES, { message: 'Choose a discount type' }),
  discountValue: z.number({ message: 'Enter a discount value' }),
  startsAt: isoDateTimeSchema,
  endsAt: isoDateTimeSchema,
});

export interface CrossFieldIssue {
  path: Array<string | number>;
  message: string;
}

/**
 * Cross-field rules (discount range by type, date ordering, maximum window).
 * It accepts partial input so the API can report these issues together with
 * regular field errors in a single 422 response (instead of one round trip per
 * mistake).
 */
export function refineCampaignIssues(data: {
  discountType?: unknown;
  discountValue?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
}): CrossFieldIssue[] {
  const issues: CrossFieldIssue[] = [];
  const { discountType, discountValue, startsAt, endsAt } = data;

  if (typeof discountValue === 'number' && Number.isFinite(discountValue)) {
    if (discountType === 'percentage') {
      if (!Number.isInteger(discountValue)) {
        issues.push({
          path: ['discountValue'],
          message: 'Percentage must be a whole number',
        });
      } else if (discountValue < LIMITS.percentageMin || discountValue > LIMITS.percentageMax) {
        issues.push({
          path: ['discountValue'],
          message: `Percentage must be between ${LIMITS.percentageMin} and ${LIMITS.percentageMax}`,
        });
      }
    } else if (discountType === 'fixed') {
      if (!Number.isInteger(discountValue)) {
        issues.push({
          path: ['discountValue'],
          message: 'Fixed discounts are stored in cents and must be a whole number',
        });
      } else if (
        discountValue < LIMITS.fixedAmountMinCents ||
        discountValue > LIMITS.fixedAmountMaxCents
      ) {
        issues.push({
          path: ['discountValue'],
          message: 'Fixed discount must be between $1.00 and $50,000.00',
        });
      }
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
          message: `Campaigns can run for at most ${LIMITS.maxWindowDays} days`,
        });
      }
    }
  }

  return issues;
}

type CampaignRefinementContext = {
  addIssue(issue: { code: 'custom'; path: Array<string | number>; message: string }): void;
};

function refineCampaignFields(
  data: z.infer<typeof campaignBaseSchema>,
  ctx: CampaignRefinementContext,
) {
  for (const issue of refineCampaignIssues(data)) {
    ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }
}

/** Fields accepted by PATCH /campaigns/:id (full replacement of the editable draft fields). */
export const campaignFieldsSchema = campaignBaseSchema.superRefine(refineCampaignFields);

/** Body accepted by POST /campaigns. `intent` lets a draft be created and scheduled/published atomically. */
export const createCampaignRequestSchema = campaignBaseSchema
  .extend({
    intent: z.enum(CREATE_INTENTS).default('draft'),
  })
  .superRefine(refineCampaignFields);

export const campaignStatusSchema = z.enum(CAMPAIGN_STATUSES);

export const campaignActionRequestSchema = z.object({
  action: z.enum(CAMPAIGN_ACTIONS, { message: 'Unknown campaign action' }),
});

export const listCampaignsQuerySchema = z.object({
  status: campaignStatusSchema.optional(),
  category: z.enum(CATEGORY_IDS).optional(),
  q: z.string().trim().max(LIMITS.searchMax).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault),
});

export type CampaignFields = z.infer<typeof campaignBaseSchema>;
export type CreateCampaignRequest = z.output<typeof createCampaignRequestSchema>;
export type CreateCampaignRequestInput = z.input<typeof createCampaignRequestSchema>;
export type ListCampaignsQuery = z.output<typeof listCampaignsQuerySchema>;

export const campaignSchema = z.object({
  id: z.string(),
  merchantId: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  category: z.enum(CATEGORY_IDS),
  discountType: z.enum(DISCOUNT_TYPES),
  discountValue: z.number().int(),
  startsAt: z.string(),
  endsAt: z.string(),
  status: campaignStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type Campaign = z.infer<typeof campaignSchema>;

export const campaignEventSchema = z.object({
  id: z.string(),
  campaignId: z.string(),
  type: z.enum(CAMPAIGN_EVENT_TYPES),
  fromStatus: campaignStatusSchema.nullable(),
  toStatus: campaignStatusSchema.nullable(),
  actor: z.string(),
  note: z.string().nullable(),
  createdAt: z.string(),
});
export type CampaignEvent = z.infer<typeof campaignEventSchema>;

export const campaignSummarySchema = z.object({
  total: z.number().int(),
  byStatus: z.record(campaignStatusSchema, z.number().int()),
});
export type CampaignSummary = z.infer<typeof campaignSummarySchema>;

export const campaignListResponseSchema = z.object({
  items: z.array(campaignSchema),
  nextCursor: z.string().nullable(),
});
export type CampaignListResponse = z.infer<typeof campaignListResponseSchema>;

export const campaignDetailResponseSchema = z.object({
  campaign: campaignSchema,
  events: z.array(campaignEventSchema),
});
export type CampaignDetailResponse = z.infer<typeof campaignDetailResponseSchema>;

export const campaignMutationResponseSchema = z.object({
  campaign: campaignSchema,
});
export type CampaignMutationResponse = z.infer<typeof campaignMutationResponseSchema>;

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

export const categoryInfoSchema = z.object({
  id: z.enum(CATEGORY_IDS),
  label: z.string(),
  description: z.string(),
  accent: z.string(),
});
export type CategoryInfoPayload = z.infer<typeof categoryInfoSchema>;

export const merchantPublicSchema = z.object({
  id: z.string(),
  name: z.string(),
  tagline: z.string(),
  initials: z.string(),
  accent: z.string(),
  operator: z.object({ name: z.string(), role: z.string() }),
});
export type MerchantPublic = z.infer<typeof merchantPublicSchema>;

export const featureFlagsSchema = z.object({
  scheduling: z.boolean(),
});
export type FeatureFlags = z.infer<typeof featureFlagsSchema>;

export const responseMetaSchema = z.object({
  generatedAt: z.string(),
  degraded: z.array(z.string()),
});
export type ResponseMeta = z.infer<typeof responseMetaSchema>;

export const campaignViewSchema = campaignSchema.extend({
  categoryInfo: categoryInfoSchema,
});
export type CampaignView = z.infer<typeof campaignViewSchema>;

export const merchantsResponseSchema = z.object({
  merchants: z.array(merchantPublicSchema),
});
export type MerchantsResponse = z.infer<typeof merchantsResponseSchema>;

export const sessionResponseSchema = z.object({
  merchant: merchantPublicSchema,
  categories: z.array(categoryInfoSchema),
  features: featureFlagsSchema,
  meta: responseMetaSchema,
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

export const dashboardResponseSchema = z.object({
  merchant: merchantPublicSchema,
  categories: z.array(categoryInfoSchema),
  features: featureFlagsSchema,
  summary: campaignSummarySchema,
  live: z.array(campaignViewSchema),
  upcoming: z.array(campaignViewSchema),
  meta: responseMetaSchema,
});
export type DashboardResponse = z.infer<typeof dashboardResponseSchema>;

export const campaignViewListResponseSchema = z.object({
  items: z.array(campaignViewSchema),
  nextCursor: z.string().nullable(),
  meta: responseMetaSchema,
});
export type CampaignViewListResponse = z.infer<typeof campaignViewListResponseSchema>;

export const campaignViewDetailResponseSchema = z.object({
  campaign: campaignViewSchema,
  events: z.array(campaignEventSchema),
  meta: responseMetaSchema,
});
export type CampaignViewDetailResponse = z.infer<typeof campaignViewDetailResponseSchema>;

export const storefrontResponseSchema = z.object({
  merchant: merchantPublicSchema,
  categories: z.array(categoryInfoSchema),
  campaigns: z.array(campaignViewSchema),
  meta: responseMetaSchema,
});
export type StorefrontResponse = z.infer<typeof storefrontResponseSchema>;
