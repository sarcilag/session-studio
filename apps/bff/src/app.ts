import { randomUUID } from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { ZodType } from 'zod';
import {
  CATEGORIES,
  DEFAULT_MERCHANT_ID,
  MERCHANTS,
  PROBLEM_TYPES,
  campaignActionRequestSchema,
  getCategory,
  getMerchant as getSharedMerchant,
  isMerchantId,
  listCampaignsQuerySchema,
  type Campaign,
  type CampaignDetailResponse,
  type CampaignListResponse,
  type CampaignMutationResponse,
  type CampaignSummary,
  type CampaignView,
  type CategoryInfoPayload,
  type DashboardResponse,
  type FeatureFlags,
  type MerchantInfo,
  type MerchantPublic,
  type SessionResponse,
  type StorefrontResponse,
} from '@mcp/shared';
import {
  CatalogClient,
  DomainApiClient,
  type CallContext,
  type CatalogMerchantPayload,
  type FetchLike,
} from './clients';
import { ApiProblem, problem } from './errors';

export interface BffLogger {
  info(payload: Record<string, unknown>, message?: string): void;
  error(payload: Record<string, unknown>, message?: string): void;
}

export interface CreateBffAppOptions {
  apiBaseUrl: string;
  catalogBaseUrl: string;
  featureScheduling: boolean;
  fetchImpl?: FetchLike;
  now?: () => Date;
  logger?: BffLogger;
}

interface CatalogContext {
  merchant: MerchantPublic;
  categories: CategoryInfoPayload[];
  degraded: string[];
}

function parseWith<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw problem(
      422,
      PROBLEM_TYPES.validation,
      'Validation failed',
      'One or more fields are invalid.',
      {
        errors: result.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.') || '(root)',
          message: issue.message,
          code: issue.code,
        })),
      },
    );
  }
  return result.data;
}

function toPublicMerchant(merchant: CatalogMerchantPayload | MerchantInfo): MerchantPublic {
  return {
    id: merchant.id,
    name: merchant.name,
    tagline: merchant.tagline,
    initials: merchant.initials,
    accent: merchant.accent,
    operator: { ...merchant.operator },
  };
}

function fallbackCategories(merchantId: string): CategoryInfoPayload[] {
  const shared = getSharedMerchant(merchantId);
  if (!shared) return [...CATEGORIES];
  return shared.categories
    .map((categoryId) => getCategory(categoryId))
    .filter((category): category is CategoryInfoPayload => Boolean(category))
    .map((category) => ({ ...category }));
}

function toCategoryPayload(raw: {
  id: string;
  label: string;
  description: string;
  accent: string;
}): CategoryInfoPayload {
  const known = getCategory(raw.id);
  return {
    id: known ? known.id : 'electronics',
    label: raw.label,
    description: raw.description,
    accent: raw.accent,
  };
}

function categoryInfoFor(
  campaign: Campaign,
  categories: CategoryInfoPayload[],
): CategoryInfoPayload {
  const fromContext = categories.find((category) => category.id === campaign.category);
  if (fromContext) return fromContext;
  return getCategory(campaign.category) ?? CATEGORIES[0]!;
}

function toCampaignView(campaign: Campaign, categories: CategoryInfoPayload[]): CampaignView {
  return { ...campaign, categoryInfo: categoryInfoFor(campaign, categories) };
}

function requestIdOf(res: Response): string {
  return String(res.locals.requestId ?? '');
}

function actorFor(merchantId: string): string {
  return getSharedMerchant(merchantId)?.operator.name ?? 'Demo operator';
}

function merchantIdOf(req: Request, optional: boolean): string {
  const raw = req.header('x-demo-merchant')?.trim();
  if (!raw || raw.length === 0) {
    if (optional) return DEFAULT_MERCHANT_ID;
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Missing demo merchant',
      `The X-Demo-Merchant header is required. Available demo merchants: ${MERCHANTS.map((merchant) => merchant.id).join(', ')}.`,
    );
  }
  if (!isMerchantId(raw)) {
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Unknown demo merchant',
      `Unknown demo merchant "${raw}". Available demo merchants: ${MERCHANTS.map((merchant) => merchant.id).join(', ')}.`,
    );
  }
  return raw;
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

export function createBffApp(options: CreateBffAppOptions): Express {
  const { logger, featureScheduling } = options;
  const now = options.now ?? (() => new Date());
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const api = new DomainApiClient(options.apiBaseUrl, fetchImpl);
  const catalog = new CatalogClient(options.catalogBaseUrl, fetchImpl);

  const features = (): FeatureFlags => ({ scheduling: featureScheduling });

  const meta = (degraded: string[]) => ({
    generatedAt: now().toISOString(),
    degraded,
  });

  const callContext = (res: Response, merchantId: string): CallContext => ({
    requestId: requestIdOf(res),
    actor: actorFor(merchantId),
  });

  async function loadCatalogContext(merchantId: string, res: Response): Promise<CatalogContext> {
    const fallbackMerchant = getSharedMerchant(merchantId);
    if (!fallbackMerchant) {
      throw problem(
        400,
        PROBLEM_TYPES.badRequest,
        'Unknown demo merchant',
        `Unknown demo merchant "${merchantId}".`,
      );
    }
    try {
      const merchant = await catalog.getMerchant(merchantId);
      return {
        merchant: toPublicMerchant(merchant),
        categories: merchant.categoryDetails.map(toCategoryPayload),
        degraded: [],
      };
    } catch (error) {
      if (error instanceof ApiProblem && error.problem.status === 404) {
        // Catalog answered authoritatively that the merchant does not exist.
        throw problem(
          404,
          PROBLEM_TYPES.notFound,
          'Merchant not found',
          `Merchant "${merchantId}" was not found in the catalog.`,
        );
      }
      logger?.error(
        { err: error, requestId: requestIdOf(res) },
        'catalog lookup failed; using shared fallback data',
      );
      return {
        merchant: toPublicMerchant(fallbackMerchant),
        categories: fallbackCategories(merchantId),
        degraded: ['catalog'],
      };
    }
  }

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
    res.json({ status: 'ok', service: 'bff' });
  });

  // Root liveness probe: hosting platforms may probe any listening port with HEAD/GET /.
  app.get('/', (_req, res) => {
    res.json({ status: 'ok', service: 'bff' });
  });

  app.get('/api/v1/merchants', async (_req, res) => {
    try {
      const merchants = await catalog.getMerchants();
      res.json({ merchants });
    } catch (error) {
      logger?.error({ err: error }, 'catalog merchants lookup failed; using shared fallback list');
      res.json({
        merchants: MERCHANTS.map((merchant) => ({
          id: merchant.id,
          name: merchant.name,
          tagline: merchant.tagline,
          initials: merchant.initials,
          accent: merchant.accent,
        })),
      });
    }
  });

  app.get('/api/v1/session', async (req, res) => {
    const merchantId = merchantIdOf(req, true);
    const context = await loadCatalogContext(merchantId, res);
    const body: SessionResponse = {
      merchant: context.merchant,
      categories: context.categories,
      features: features(),
      meta: meta(context.degraded),
    };
    res.json(body);
  });

  app.get('/api/v1/dashboard', async (req, res) => {
    const merchantId = merchantIdOf(req, false);
    const call = callContext(res, merchantId);
    const [context, summary, livePage, upcomingPage] = await Promise.all([
      loadCatalogContext(merchantId, res),
      api.summary<CampaignSummary>(merchantId, call),
      api.list<CampaignListResponse>(merchantId, { status: 'active', limit: 50 }, call),
      api.list<CampaignListResponse>(merchantId, { status: 'scheduled', limit: 50 }, call),
    ]);

    const live = [...livePage.items]
      .sort((a, b) => a.endsAt.localeCompare(b.endsAt))
      .slice(0, 4)
      .map((campaign) => toCampaignView(campaign, context.categories));
    const upcoming = [...upcomingPage.items]
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .slice(0, 4)
      .map((campaign) => toCampaignView(campaign, context.categories));

    const body: DashboardResponse = {
      merchant: context.merchant,
      categories: context.categories,
      features: features(),
      summary,
      live,
      upcoming,
      meta: meta(context.degraded),
    };
    res.json(body);
  });

  app.get('/api/v1/campaigns', async (req, res) => {
    const merchantId = merchantIdOf(req, false);
    const call = callContext(res, merchantId);
    const rawQuery: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(req.query)) {
      if (value !== undefined) rawQuery[key] = value;
    }
    const query = parseWith(listCampaignsQuerySchema, rawQuery);
    const [context, page] = await Promise.all([
      loadCatalogContext(merchantId, res),
      api.list<CampaignListResponse>(merchantId, query, call),
    ]);
    res.json({
      items: page.items.map((campaign) => toCampaignView(campaign, context.categories)),
      nextCursor: page.nextCursor,
      meta: meta(context.degraded),
    });
  });

  app.get('/api/v1/campaigns/:id', async (req, res) => {
    const merchantId = merchantIdOf(req, false);
    const call = callContext(res, merchantId);
    const id = String(req.params.id ?? '');
    if (id === 'summary') {
      throw problem(
        404,
        PROBLEM_TYPES.notFound,
        'Not found',
        'No BFF route matches GET /api/v1/campaigns/summary. Use GET /api/v1/dashboard for aggregated metrics.',
      );
    }
    const [context, detail] = await Promise.all([
      loadCatalogContext(merchantId, res),
      api.detail<CampaignDetailResponse>(merchantId, id, call),
    ]);
    if (!detail || !detail.campaign || !Array.isArray(detail.events)) {
      throw problem(
        502,
        PROBLEM_TYPES.upstreamUnavailable,
        'Unexpected upstream response',
        'The campaigns service returned an unexpected payload.',
      );
    }
    res.json({
      campaign: toCampaignView(detail.campaign, context.categories),
      events: detail.events,
      meta: meta(context.degraded),
    });
  });

  app.post('/api/v1/campaigns', async (req, res) => {
    const merchantId = merchantIdOf(req, false);
    const call = callContext(res, merchantId);
    const idempotencyKey = req.header('idempotency-key')?.trim() || undefined;
    const [context, created] = await Promise.all([
      loadCatalogContext(merchantId, res),
      api.create<CampaignMutationResponse>(merchantId, req.body, call, idempotencyKey),
    ]);
    if (created.replayed) res.setHeader('Idempotency-Replayed', 'true');
    res
      .status(201)
      .location(`/api/v1/campaigns/${created.data.campaign.id}`)
      .json({ campaign: toCampaignView(created.data.campaign, context.categories) });
  });

  app.patch('/api/v1/campaigns/:id', async (req, res) => {
    const merchantId = merchantIdOf(req, false);
    const call = callContext(res, merchantId);
    const id = String(req.params.id ?? '');
    const [context, updated] = await Promise.all([
      loadCatalogContext(merchantId, res),
      api.patch<CampaignMutationResponse>(merchantId, id, req.body, call),
    ]);
    res.json({ campaign: toCampaignView(updated.campaign, context.categories) });
  });

  app.post('/api/v1/campaigns/:id/actions', async (req, res) => {
    const merchantId = merchantIdOf(req, false);
    const call = callContext(res, merchantId);
    const id = String(req.params.id ?? '');
    const body = parseWith(campaignActionRequestSchema, req.body);
    if (body.action === 'schedule' && !featureScheduling) {
      throw problem(
        403,
        PROBLEM_TYPES.featureDisabled,
        'Scheduling is not enabled yet',
        'Campaign scheduling is in dark launch for this workspace. Save the campaign as a draft or publish it now instead.',
      );
    }
    const [context, updated] = await Promise.all([
      loadCatalogContext(merchantId, res),
      api.action<CampaignMutationResponse>(merchantId, id, body.action, call),
    ]);
    res.json({ campaign: toCampaignView(updated.campaign, context.categories) });
  });

  app.get('/api/v1/storefront', async (req, res) => {
    const merchantId = merchantIdOf(req, false);
    const call = callContext(res, merchantId);
    const [context, livePage] = await Promise.all([
      loadCatalogContext(merchantId, res),
      api.list<CampaignListResponse>(merchantId, { status: 'active', limit: 50 }, call),
    ]);
    const campaigns = [...livePage.items]
      .sort((a, b) => a.endsAt.localeCompare(b.endsAt))
      .map((campaign) => toCampaignView(campaign, context.categories));
    const body: StorefrontResponse = {
      merchant: context.merchant,
      categories: context.categories,
      campaigns,
      meta: meta(context.degraded),
    };
    res.json(body);
  });

  app.use((req, _res, next) => {
    next(
      problem(
        404,
        PROBLEM_TYPES.notFound,
        'Not found',
        `No BFF route matches ${req.method} ${req.path}.`,
      ),
    );
  });

  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    const requestId = res.locals.requestId as string | undefined;
    const instance = req.originalUrl;
    const send = (
      status: number,
      payload: { type: string; title: string; status: number; detail: string; errors?: unknown },
    ) => {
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
