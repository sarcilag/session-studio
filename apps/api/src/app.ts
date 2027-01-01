import { createHash, randomUUID } from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { PGlite } from '@electric-sql/pglite';
import type { ZodType } from 'zod';
import {
  PROBLEM_TYPES,
  campaignActionRequestSchema,
  campaignFieldsSchema,
  createCampaignRequestSchema,
  isMerchantId,
  listCampaignsQuerySchema,
  refineCampaignIssues,
  type Campaign,
  type CampaignAction,
  type CampaignDetailResponse,
  type CampaignFields,
  type CampaignListResponse,
  type CampaignMutationResponse,
  type CampaignSummary,
  type ProblemDetails,
} from '@mcp/shared';
import { assertEditableDraft, needsOverlapCheck, planTransition } from './domain/campaignRules';
import { ApiProblem, problem, validationProblem } from './errors';
import { CampaignRepository, type CampaignDraftFields } from './repository';
import type { Db } from './db';

export interface ApiLogger {
  info(payload: Record<string, unknown>, message?: string): void;
  error(payload: Record<string, unknown>, message?: string): void;
}

export interface CreateApiAppOptions {
  db: PGlite;
  now?: () => Date;
  logger?: ApiLogger;
}

const ACTOR_MAX_LENGTH = 80;
const IDEMPOTENCY_KEY_MIN = 8;
const IDEMPOTENCY_KEY_MAX = 128;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(source)
        .sort()
        .map((key) => [key, canonicalize(source[key])]),
    );
  }
  return value;
}

function sha256(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(value)))
    .digest('hex');
}

function parseWith<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw validationProblem(result.error.issues);
  return result.data;
}

/**
 * Campaign payloads combine regular field errors with cross-field rules. Zod
 * skips object refinements when a field is already invalid, so we merge the
 * cross-field issues ourselves to report every problem in one response.
 */
function parseCampaignPayload<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;

  const issues: Array<{ path: PropertyKey[]; message: string; code?: string }> = [
    ...result.error.issues,
  ];
  const raw =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const seen = new Set(result.error.issues.map((issue) => issue.path.map(String).join('.')));
  for (const extra of refineCampaignIssues(raw)) {
    const key = extra.path.map(String).join('.');
    if (!seen.has(key)) {
      issues.push({ path: extra.path, message: extra.message, code: 'custom' });
    }
  }
  throw validationProblem(issues);
}

function requireMerchantId(req: Request): string {
  const merchantId = req.header('x-merchant-id')?.trim();
  if (!merchantId) {
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Missing merchant context',
      'The X-Merchant-Id header is required for this endpoint.',
    );
  }
  if (!isMerchantId(merchantId)) {
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Unknown merchant',
      `Merchant "${merchantId}" is not part of this demo workspace.`,
    );
  }
  return merchantId;
}

function requireActor(req: Request): string {
  const actor = req.header('x-actor')?.trim();
  return actor ? actor.slice(0, ACTOR_MAX_LENGTH) : 'Demo operator';
}

function requireCampaign(campaign: Campaign | null, merchantId: string): Campaign {
  if (!campaign || campaign.merchantId !== merchantId) {
    throw problem(
      404,
      PROBLEM_TYPES.notFound,
      'Campaign not found',
      'The campaign does not exist or is not available in this workspace.',
    );
  }
  return campaign;
}

function changedFields(previous: Campaign, next: Campaign): string[] {
  const fields: Array<
    keyof Pick<
      Campaign,
      | 'title'
      | 'description'
      | 'category'
      | 'discountType'
      | 'discountValue'
      | 'startsAt'
      | 'endsAt'
    >
  > = ['title', 'description', 'category', 'discountType', 'discountValue', 'startsAt', 'endsAt'];
  return fields.filter((field) => previous[field] !== next[field]);
}

async function transitionCampaign(
  repo: CampaignRepository,
  tx: Db,
  input: { campaign: Campaign; action: CampaignAction; actor: string; now: Date },
): Promise<Campaign> {
  const { campaign, action, actor, now } = input;
  const plan = planTransition(campaign, action, now);

  if (needsOverlapCheck(action)) {
    const conflict = await repo.findOverlapping(
      tx,
      campaign.merchantId,
      campaign.category,
      campaign.startsAt,
      campaign.endsAt,
      campaign.id,
    );
    if (conflict) {
      throw problem(
        409,
        PROBLEM_TYPES.overlapConflict,
        'Campaign overlaps another campaign',
        `"${campaign.title}" overlaps with "${conflict.title}" in the same category (${conflict.startsAt.slice(0, 10)} to ${conflict.endsAt.slice(0, 10)}). Two scheduled or live campaigns cannot target the same category on overlapping dates.`,
      );
    }
  }

  const updated = await repo.updateStatus(tx, campaign.id, campaign.status, {
    status: plan.toStatus,
    endedAt: plan.endedAt ?? null,
    updatedAt: now.toISOString(),
  });
  if (!updated) {
    throw problem(
      409,
      PROBLEM_TYPES.stateConflict,
      'Campaign changed concurrently',
      'The campaign was updated by someone else. Reload it and try again.',
    );
  }

  await repo.insertEvent(tx, {
    campaignId: updated.id,
    type: plan.eventType,
    fromStatus: campaign.status,
    toStatus: plan.toStatus,
    actor,
    note: plan.note ?? null,
    createdAt: now.toISOString(),
  });

  return updated;
}

function bodyParserError(error: unknown): ApiProblem | null {
  const type = (error as { type?: string } | null)?.type;
  if (type === 'entity.parse.failed') {
    return problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Malformed JSON body',
      'Request body must be valid JSON.',
    );
  }
  if (type === 'entity.too.large') {
    return problem(
      413,
      PROBLEM_TYPES.badRequest,
      'Payload too large',
      'Request body exceeds the 32 KB limit.',
    );
  }
  return null;
}

export function createApiApp(options: CreateApiAppOptions): Express {
  const { db, logger } = options;
  const now = options.now ?? (() => new Date());
  const repo = new CampaignRepository(db);
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(express.json({ limit: '32kb' }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header('x-request-id')?.trim();
    const requestId = incoming && incoming.length <= 80 ? incoming : randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('x-request-id', requestId);
    const startedAt = performance.now();
    res.on('finish', () => {
      logger?.info(
        {
          requestId,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Math.round(performance.now() - startedAt),
        },
        'request completed',
      );
    });
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'api' });
  });

  // Root liveness probe: hosting platforms may probe any listening port with HEAD/GET /.
  app.get('/', (_req, res) => {
    res.json({ status: 'ok', service: 'api' });
  });

  app.get('/api/v1/campaigns/summary', async (req, res) => {
    const merchantId = requireMerchantId(req);
    const nowIso = now().toISOString();
    const summary: CampaignSummary = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      return repo.summary(merchantId, tx);
    });
    res.json(summary);
  });

  app.get('/api/v1/campaigns', async (req, res) => {
    const merchantId = requireMerchantId(req);
    const query = parseWith(listCampaignsQuerySchema, { ...req.query });
    const nowIso = now().toISOString();
    const result: CampaignListResponse = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      return repo.list(merchantId, query, tx);
    });
    res.json(result);
  });

  app.get('/api/v1/campaigns/:id', async (req, res) => {
    const merchantId = requireMerchantId(req);
    const id = String(req.params.id ?? '');
    const nowIso = now().toISOString();
    const detail: CampaignDetailResponse = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      const campaign = requireCampaign(await repo.findById(tx, id), merchantId);
      const events = await repo.listEvents(tx, campaign.id);
      return { campaign, events };
    });
    res.json(detail);
  });

  app.post('/api/v1/campaigns', async (req, res) => {
    const merchantId = requireMerchantId(req);
    const actor = requireActor(req);
    const input = parseCampaignPayload(createCampaignRequestSchema, req.body);

    const rawKey = req.header('idempotency-key')?.trim();
    const idempotencyKey = rawKey && rawKey.length > 0 ? rawKey : null;
    if (
      idempotencyKey &&
      (idempotencyKey.length < IDEMPOTENCY_KEY_MIN || idempotencyKey.length > IDEMPOTENCY_KEY_MAX)
    ) {
      throw problem(
        400,
        PROBLEM_TYPES.badRequest,
        'Invalid Idempotency-Key',
        `Idempotency-Key must be between ${IDEMPOTENCY_KEY_MIN} and ${IDEMPOTENCY_KEY_MAX} characters.`,
      );
    }
    const requestHash = sha256(req.body ?? null);
    const nowDate = now();
    const nowIso = nowDate.toISOString();

    const outcome = await repo.transaction(async (tx) => {
      if (idempotencyKey) {
        const existing = await repo.getIdempotency(tx, merchantId, idempotencyKey);
        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw problem(
              409,
              PROBLEM_TYPES.idempotencyConflict,
              'Idempotency key reused with a different request',
              'This Idempotency-Key was already used with a different request payload. Use a new key for a new campaign.',
            );
          }
          return { replayed: true, body: existing.responseJson as CampaignMutationResponse };
        }
      }

      await repo.reconcile(tx, nowIso);

      const fields: CampaignDraftFields = {
        title: input.title,
        description: input.description ?? null,
        category: input.category,
        discountType: input.discountType,
        discountValue: input.discountValue,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
      };

      let campaign = await repo.insertCampaign(tx, {
        ...fields,
        merchantId,
        createdAt: nowIso,
      });
      await repo.insertEvent(tx, {
        campaignId: campaign.id,
        type: 'created',
        fromStatus: null,
        toStatus: 'draft',
        actor,
        note: input.intent === 'draft' ? 'Draft created' : `Created with intent to ${input.intent}`,
        createdAt: nowIso,
      });

      if (input.intent !== 'draft') {
        const action: CampaignAction = input.intent === 'schedule' ? 'schedule' : 'publish';
        campaign = await transitionCampaign(repo, tx, { campaign, action, actor, now: nowDate });
      }

      const body: CampaignMutationResponse = { campaign };
      if (idempotencyKey) {
        await repo.saveIdempotency(tx, merchantId, idempotencyKey, requestHash, body, nowIso);
      }
      return { replayed: false, body };
    });

    if (outcome.replayed) res.setHeader('Idempotency-Replayed', 'true');
    res.status(201).location(`/api/v1/campaigns/${outcome.body.campaign.id}`).json(outcome.body);
  });

  app.patch('/api/v1/campaigns/:id', async (req, res) => {
    const merchantId = requireMerchantId(req);
    const actor = requireActor(req);
    const id = String(req.params.id ?? '');
    const fields = parseCampaignPayload(campaignFieldsSchema, req.body) as CampaignFields;
    const nowIso = now().toISOString();

    const result: CampaignMutationResponse = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      const existing = requireCampaign(await repo.findById(tx, id), merchantId);
      assertEditableDraft(existing);

      const updated = await repo.updateDraft(
        tx,
        existing.id,
        {
          title: fields.title,
          description: fields.description ?? null,
          category: fields.category,
          discountType: fields.discountType,
          discountValue: fields.discountValue,
          startsAt: fields.startsAt,
          endsAt: fields.endsAt,
        },
        nowIso,
      );
      if (!updated) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Campaign changed concurrently',
          'The campaign was updated by someone else. Reload it and try again.',
        );
      }

      const changed = changedFields(existing, updated);
      await repo.insertEvent(tx, {
        campaignId: updated.id,
        type: 'updated',
        fromStatus: 'draft',
        toStatus: 'draft',
        actor,
        note:
          changed.length > 0
            ? `Updated ${changed.join(', ')}`
            : 'Draft saved with no field changes',
        createdAt: nowIso,
      });
      return { campaign: updated };
    });

    res.json(result);
  });

  app.post('/api/v1/campaigns/:id/actions', async (req, res) => {
    const merchantId = requireMerchantId(req);
    const actor = requireActor(req);
    const id = String(req.params.id ?? '');
    const body = parseWith(campaignActionRequestSchema, req.body);
    const nowDate = now();
    const nowIso = nowDate.toISOString();

    const result: CampaignMutationResponse = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      const existing = requireCampaign(await repo.findById(tx, id), merchantId);
      const campaign = await transitionCampaign(repo, tx, {
        campaign: existing,
        action: body.action,
        actor,
        now: nowDate,
      });
      return { campaign };
    });

    res.json(result);
  });

  app.use((req, _res, next) => {
    next(
      problem(
        404,
        PROBLEM_TYPES.notFound,
        'Not found',
        `No API route matches ${req.method} ${req.path}.`,
      ),
    );
  });

  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    const requestId = res.locals.requestId as string | undefined;
    const instance = req.originalUrl;
    const send = (status: number, payload: ProblemDetails) => {
      res
        .status(status)
        .type('application/problem+json')
        .json({ ...payload, instance, requestId });
    };

    if (error instanceof ApiProblem) {
      send(error.problem.status, error.problem);
      return;
    }

    const parseError = bodyParserError(error);
    if (parseError) {
      send(parseError.problem.status, parseError.problem);
      return;
    }

    logger?.error({ err: error, requestId }, 'unhandled error');
    send(500, {
      type: PROBLEM_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: 'An unexpected error occurred. Please try again later.',
    });
  });

  return app;
}
