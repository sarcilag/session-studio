import { randomUUID } from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { ZodType } from 'zod';
import {
  TRACKS,
  DEFAULT_WORKSPACE_ID,
  WORKSPACES,
  PROBLEM_TYPES,
  sessionActionRequestSchema,
  getTrack,
  getWorkspace as getSharedWorkspace,
  isWorkspaceId,
  listSessionsQuerySchema,
  type Session,
  type SessionDetailResponse,
  type SessionListResponse,
  type SessionMutationResponse,
  type SessionSummary,
  type SessionView,
  type TrackInfoPayload,
  type DashboardResponse,
  type FeatureFlags,
  type WorkspaceInfo,
  type WorkspacePublic,
  type WorkspaceContextResponse,
  type PublicScheduleResponse,
} from '@mcp/shared';
import {
  CatalogClient,
  DomainApiClient,
  type CallContext,
  type CatalogWorkspacePayload,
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
  workspace: WorkspacePublic;
  tracks: TrackInfoPayload[];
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

function toPublicWorkspace(workspace: CatalogWorkspacePayload | WorkspaceInfo): WorkspacePublic {
  return {
    id: workspace.id,
    name: workspace.name,
    tagline: workspace.tagline,
    initials: workspace.initials,
    accent: workspace.accent,
    operator: { ...workspace.operator },
  };
}

function fallbackTracks(workspaceId: string): TrackInfoPayload[] {
  const shared = getSharedWorkspace(workspaceId);
  if (!shared) return [...TRACKS];
  return shared.tracks
    .map((trackId) => getTrack(trackId))
    .filter((track): track is TrackInfoPayload => Boolean(track))
    .map((track) => ({ ...track }));
}

function toTrackPayload(raw: {
  id: string;
  label: string;
  description: string;
  accent: string;
}): TrackInfoPayload {
  const known = getTrack(raw.id);
  return {
    id: known ? known.id : 'data',
    label: raw.label,
    description: raw.description,
    accent: raw.accent,
  };
}

function trackInfoFor(session: Session, tracks: TrackInfoPayload[]): TrackInfoPayload {
  const fromContext = tracks.find((track) => track.id === session.track);
  if (fromContext) return fromContext;
  return getTrack(session.track) ?? TRACKS[0]!;
}

function toSessionView(session: Session, tracks: TrackInfoPayload[]): SessionView {
  return { ...session, trackInfo: trackInfoFor(session, tracks) };
}

function requestIdOf(res: Response): string {
  return String(res.locals.requestId ?? '');
}

function actorFor(workspaceId: string): string {
  return getSharedWorkspace(workspaceId)?.operator.name ?? 'Demo operator';
}

function workspaceIdOf(req: Request, optional: boolean): string {
  const raw = req.header('x-demo-workspace')?.trim();
  if (!raw || raw.length === 0) {
    if (optional) return DEFAULT_WORKSPACE_ID;
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Missing demo workspace',
      `The X-Demo-Workspace header is required. Available demo workspaces: ${WORKSPACES.map((workspace) => workspace.id).join(', ')}.`,
    );
  }
  if (!isWorkspaceId(raw)) {
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Unknown demo workspace',
      `Unknown demo workspace "${raw}". Available demo workspaces: ${WORKSPACES.map((workspace) => workspace.id).join(', ')}.`,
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

  const callContext = (res: Response, workspaceId: string): CallContext => ({
    requestId: requestIdOf(res),
    actor: actorFor(workspaceId),
  });

  async function loadCatalogContext(workspaceId: string, res: Response): Promise<CatalogContext> {
    const fallbackWorkspace = getSharedWorkspace(workspaceId);
    if (!fallbackWorkspace) {
      throw problem(
        400,
        PROBLEM_TYPES.badRequest,
        'Unknown demo workspace',
        `Unknown demo workspace "${workspaceId}".`,
      );
    }
    try {
      const workspace = await catalog.getWorkspace(workspaceId);
      return {
        workspace: toPublicWorkspace(workspace),
        tracks: workspace.trackDetails.map(toTrackPayload),
        degraded: [],
      };
    } catch (error) {
      if (error instanceof ApiProblem && error.problem.status === 404) {
        // Catalog answered authoritatively that the workspace does not exist.
        throw problem(
          404,
          PROBLEM_TYPES.notFound,
          'Workspace not found',
          `Workspace "${workspaceId}" was not found in the catalog.`,
        );
      }
      logger?.error(
        { err: error, requestId: requestIdOf(res) },
        'catalog lookup failed; using shared fallback data',
      );
      return {
        workspace: toPublicWorkspace(fallbackWorkspace),
        tracks: fallbackTracks(workspaceId),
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

  app.get('/api/v1/workspaces', async (_req, res) => {
    try {
      const workspaces = await catalog.getWorkspaces();
      res.json({ workspaces });
    } catch (error) {
      logger?.error({ err: error }, 'catalog workspaces lookup failed; using shared fallback list');
      res.json({
        workspaces: WORKSPACES.map((workspace) => ({
          id: workspace.id,
          name: workspace.name,
          tagline: workspace.tagline,
          initials: workspace.initials,
          accent: workspace.accent,
        })),
      });
    }
  });

  app.get('/api/v1/workspace', async (req, res) => {
    const workspaceId = workspaceIdOf(req, true);
    const context = await loadCatalogContext(workspaceId, res);
    const body: WorkspaceContextResponse = {
      workspace: context.workspace,
      tracks: context.tracks,
      features: features(),
      meta: meta(context.degraded),
    };
    res.json(body);
  });

  app.get('/api/v1/dashboard', async (req, res) => {
    const workspaceId = workspaceIdOf(req, false);
    const call = callContext(res, workspaceId);
    const [context, summary, livePage, upcomingPage] = await Promise.all([
      loadCatalogContext(workspaceId, res),
      api.summary<SessionSummary>(workspaceId, call),
      api.list<SessionListResponse>(workspaceId, { status: 'active', limit: 50 }, call),
      api.list<SessionListResponse>(workspaceId, { status: 'scheduled', limit: 50 }, call),
    ]);

    const live = [...livePage.items]
      .sort((a, b) => a.endsAt.localeCompare(b.endsAt))
      .slice(0, 4)
      .map((session) => toSessionView(session, context.tracks));
    const upcoming = [...upcomingPage.items]
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .slice(0, 4)
      .map((session) => toSessionView(session, context.tracks));

    const body: DashboardResponse = {
      workspace: context.workspace,
      tracks: context.tracks,
      features: features(),
      summary,
      live,
      upcoming,
      meta: meta(context.degraded),
    };
    res.json(body);
  });

  app.get('/api/v1/sessions', async (req, res) => {
    const workspaceId = workspaceIdOf(req, false);
    const call = callContext(res, workspaceId);
    const rawQuery: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(req.query)) {
      if (value !== undefined) rawQuery[key] = value;
    }
    const query = parseWith(listSessionsQuerySchema, rawQuery);
    const [context, page] = await Promise.all([
      loadCatalogContext(workspaceId, res),
      api.list<SessionListResponse>(workspaceId, query, call),
    ]);
    res.json({
      items: page.items.map((session) => toSessionView(session, context.tracks)),
      nextCursor: page.nextCursor,
      meta: meta(context.degraded),
    });
  });

  app.get('/api/v1/sessions/:id', async (req, res) => {
    const workspaceId = workspaceIdOf(req, false);
    const call = callContext(res, workspaceId);
    const id = String(req.params.id ?? '');
    if (id === 'summary') {
      throw problem(
        404,
        PROBLEM_TYPES.notFound,
        'Not found',
        'No BFF route matches GET /api/v1/sessions/summary. Use GET /api/v1/dashboard for aggregated metrics.',
      );
    }
    const [context, detail] = await Promise.all([
      loadCatalogContext(workspaceId, res),
      api.detail<SessionDetailResponse>(workspaceId, id, call),
    ]);
    if (!detail || !detail.session || !Array.isArray(detail.events)) {
      throw problem(
        502,
        PROBLEM_TYPES.upstreamUnavailable,
        'Unexpected upstream response',
        'The sessions service returned an unexpected payload.',
      );
    }
    res.json({
      session: toSessionView(detail.session, context.tracks),
      events: detail.events,
      meta: meta(context.degraded),
    });
  });

  app.post('/api/v1/sessions', async (req, res) => {
    const workspaceId = workspaceIdOf(req, false);
    const call = callContext(res, workspaceId);
    const idempotencyKey = req.header('idempotency-key')?.trim() || undefined;
    const [context, created] = await Promise.all([
      loadCatalogContext(workspaceId, res),
      api.create<SessionMutationResponse>(workspaceId, req.body, call, idempotencyKey),
    ]);
    if (created.replayed) res.setHeader('Idempotency-Replayed', 'true');
    res
      .status(201)
      .location(`/api/v1/sessions/${created.data.session.id}`)
      .json({ session: toSessionView(created.data.session, context.tracks) });
  });

  app.patch('/api/v1/sessions/:id', async (req, res) => {
    const workspaceId = workspaceIdOf(req, false);
    const call = callContext(res, workspaceId);
    const id = String(req.params.id ?? '');
    const [context, updated] = await Promise.all([
      loadCatalogContext(workspaceId, res),
      api.patch<SessionMutationResponse>(workspaceId, id, req.body, call),
    ]);
    res.json({ session: toSessionView(updated.session, context.tracks) });
  });

  app.post('/api/v1/sessions/:id/actions', async (req, res) => {
    const workspaceId = workspaceIdOf(req, false);
    const call = callContext(res, workspaceId);
    const id = String(req.params.id ?? '');
    const body = parseWith(sessionActionRequestSchema, req.body);
    if (body.action === 'schedule' && !featureScheduling) {
      throw problem(
        403,
        PROBLEM_TYPES.featureDisabled,
        'Scheduling is not enabled yet',
        'Session scheduling is in dark launch for this workspace. Save the session as a draft or publish it now instead.',
      );
    }
    const [context, updated] = await Promise.all([
      loadCatalogContext(workspaceId, res),
      api.action<SessionMutationResponse>(workspaceId, id, body.action, call),
    ]);
    res.json({ session: toSessionView(updated.session, context.tracks) });
  });

  app.get('/api/v1/schedule', async (req, res) => {
    const workspaceId = workspaceIdOf(req, false);
    const call = callContext(res, workspaceId);
    const [context, livePage] = await Promise.all([
      loadCatalogContext(workspaceId, res),
      api.list<SessionListResponse>(workspaceId, { status: 'active', limit: 50 }, call),
    ]);
    const sessions = [...livePage.items]
      .sort((a, b) => a.endsAt.localeCompare(b.endsAt))
      .map((session) => toSessionView(session, context.tracks));
    const body: PublicScheduleResponse = {
      workspace: context.workspace,
      tracks: context.tracks,
      sessions,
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
