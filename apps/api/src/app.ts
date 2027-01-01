import { createHash, randomUUID } from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { PGlite } from '@electric-sql/pglite';
import type { ZodType } from 'zod';
import {
  PROBLEM_TYPES,
  sessionActionRequestSchema,
  sessionFieldsSchema,
  createSessionRequestSchema,
  isWorkspaceId,
  listSessionsQuerySchema,
  refineSessionIssues,
  type Session,
  type SessionAction,
  type SessionDetailResponse,
  type SessionFields,
  type SessionListResponse,
  type SessionMutationResponse,
  type SessionSummary,
  type ProblemDetails,
} from '@mcp/shared';
import { assertEditableDraft, needsOverlapCheck, planTransition } from './domain/sessionRules';
import { ApiProblem, problem, validationProblem } from './errors';
import { SessionRepository, type SessionDraftFields } from './repository';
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
 * Session payloads combine regular field errors with cross-field rules. Zod
 * skips object refinements when a field is already invalid, so we merge the
 * cross-field issues ourselves to report every problem in one response.
 */
function parseSessionPayload<T>(schema: ZodType<T>, body: unknown): T {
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
  for (const extra of refineSessionIssues(raw)) {
    const key = extra.path.map(String).join('.');
    if (!seen.has(key)) {
      issues.push({ path: extra.path, message: extra.message, code: 'custom' });
    }
  }
  throw validationProblem(issues);
}

function requireWorkspaceId(req: Request): string {
  const workspaceId = req.header('x-workspace-id')?.trim();
  if (!workspaceId) {
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Missing workspace context',
      'The X-Workspace-Id header is required for this endpoint.',
    );
  }
  if (!isWorkspaceId(workspaceId)) {
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Unknown workspace',
      `Workspace "${workspaceId}" is not part of this demo.`,
    );
  }
  return workspaceId;
}

function requireActor(req: Request): string {
  const actor = req.header('x-actor')?.trim();
  return actor ? actor.slice(0, ACTOR_MAX_LENGTH) : 'Demo operator';
}

function requireSession(session: Session | null, workspaceId: string): Session {
  if (!session || session.workspaceId !== workspaceId) {
    throw problem(
      404,
      PROBLEM_TYPES.notFound,
      'Session not found',
      'The session does not exist or is not available in this workspace.',
    );
  }
  return session;
}

function changedFields(previous: Session, next: Session): string[] {
  const fields: Array<
    keyof Pick<Session, 'title' | 'description' | 'track' | 'capacity' | 'startsAt' | 'endsAt'>
  > = ['title', 'description', 'track', 'capacity', 'startsAt', 'endsAt'];
  return fields.filter((field) => previous[field] !== next[field]);
}

async function transitionSession(
  repo: SessionRepository,
  tx: Db,
  input: { session: Session; action: SessionAction; actor: string; now: Date },
): Promise<Session> {
  const { session, action, actor, now } = input;
  const plan = planTransition(session, action, now);

  if (needsOverlapCheck(action)) {
    const conflict = await repo.findOverlapping(
      tx,
      session.workspaceId,
      session.track,
      session.startsAt,
      session.endsAt,
      session.id,
    );
    if (conflict) {
      throw problem(
        409,
        PROBLEM_TYPES.overlapConflict,
        'Session overlaps another session',
        `"${session.title}" overlaps with "${conflict.title}" in the same track (${conflict.startsAt.slice(0, 10)} to ${conflict.endsAt.slice(0, 10)}). Two scheduled or live sessions cannot target the same track on overlapping dates.`,
      );
    }
  }

  const updated = await repo.updateStatus(tx, session.id, session.status, {
    status: plan.toStatus,
    endedAt: plan.endedAt ?? null,
    updatedAt: now.toISOString(),
  });
  if (!updated) {
    throw problem(
      409,
      PROBLEM_TYPES.stateConflict,
      'Session changed concurrently',
      'The session was updated by someone else. Reload it and try again.',
    );
  }

  await repo.insertEvent(tx, {
    sessionId: updated.id,
    type: plan.eventType,
    fromStatus: session.status,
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
  const repo = new SessionRepository(db);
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

  app.get('/api/v1/sessions/summary', async (req, res) => {
    const workspaceId = requireWorkspaceId(req);
    const nowIso = now().toISOString();
    const summary: SessionSummary = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      return repo.summary(workspaceId, tx);
    });
    res.json(summary);
  });

  app.get('/api/v1/sessions', async (req, res) => {
    const workspaceId = requireWorkspaceId(req);
    const query = parseWith(listSessionsQuerySchema, { ...req.query });
    const nowIso = now().toISOString();
    const result: SessionListResponse = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      return repo.list(workspaceId, query, tx);
    });
    res.json(result);
  });

  app.get('/api/v1/sessions/:id', async (req, res) => {
    const workspaceId = requireWorkspaceId(req);
    const id = String(req.params.id ?? '');
    const nowIso = now().toISOString();
    const detail: SessionDetailResponse = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      const session = requireSession(await repo.findById(tx, id), workspaceId);
      const events = await repo.listEvents(tx, session.id);
      return { session, events };
    });
    res.json(detail);
  });

  app.post('/api/v1/sessions', async (req, res) => {
    const workspaceId = requireWorkspaceId(req);
    const actor = requireActor(req);
    const input = parseSessionPayload(createSessionRequestSchema, req.body);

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
        const existing = await repo.getIdempotency(tx, workspaceId, idempotencyKey);
        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw problem(
              409,
              PROBLEM_TYPES.idempotencyConflict,
              'Idempotency key reused with a different request',
              'This Idempotency-Key was already used with a different request payload. Use a new key for a new session.',
            );
          }
          return { replayed: true, body: existing.responseJson as SessionMutationResponse };
        }
      }

      await repo.reconcile(tx, nowIso);

      const fields: SessionDraftFields = {
        title: input.title,
        description: input.description ?? null,
        track: input.track,
        capacity: input.capacity,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
      };

      let session = await repo.insertSession(tx, {
        ...fields,
        workspaceId,
        createdAt: nowIso,
      });
      await repo.insertEvent(tx, {
        sessionId: session.id,
        type: 'created',
        fromStatus: null,
        toStatus: 'draft',
        actor,
        note: input.intent === 'draft' ? 'Draft created' : `Created with intent to ${input.intent}`,
        createdAt: nowIso,
      });

      if (input.intent !== 'draft') {
        const action: SessionAction = input.intent === 'schedule' ? 'schedule' : 'publish';
        session = await transitionSession(repo, tx, { session, action, actor, now: nowDate });
      }

      const body: SessionMutationResponse = { session };
      if (idempotencyKey) {
        await repo.saveIdempotency(tx, workspaceId, idempotencyKey, requestHash, body, nowIso);
      }
      return { replayed: false, body };
    });

    if (outcome.replayed) res.setHeader('Idempotency-Replayed', 'true');
    res.status(201).location(`/api/v1/sessions/${outcome.body.session.id}`).json(outcome.body);
  });

  app.patch('/api/v1/sessions/:id', async (req, res) => {
    const workspaceId = requireWorkspaceId(req);
    const actor = requireActor(req);
    const id = String(req.params.id ?? '');
    const fields = parseSessionPayload(sessionFieldsSchema, req.body) as SessionFields;
    const nowIso = now().toISOString();

    const result: SessionMutationResponse = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      const existing = requireSession(await repo.findById(tx, id), workspaceId);
      assertEditableDraft(existing);

      const updated = await repo.updateDraft(
        tx,
        existing.id,
        {
          title: fields.title,
          description: fields.description ?? null,
          track: fields.track,
          capacity: fields.capacity,
          startsAt: fields.startsAt,
          endsAt: fields.endsAt,
        },
        nowIso,
      );
      if (!updated) {
        throw problem(
          409,
          PROBLEM_TYPES.stateConflict,
          'Session changed concurrently',
          'The session was updated by someone else. Reload it and try again.',
        );
      }

      const changed = changedFields(existing, updated);
      await repo.insertEvent(tx, {
        sessionId: updated.id,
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
      return { session: updated };
    });

    res.json(result);
  });

  app.post('/api/v1/sessions/:id/actions', async (req, res) => {
    const workspaceId = requireWorkspaceId(req);
    const actor = requireActor(req);
    const id = String(req.params.id ?? '');
    const body = parseWith(sessionActionRequestSchema, req.body);
    const nowDate = now();
    const nowIso = nowDate.toISOString();

    const result: SessionMutationResponse = await repo.transaction(async (tx) => {
      await repo.reconcile(tx, nowIso);
      const existing = requireSession(await repo.findById(tx, id), workspaceId);
      const session = await transitionSession(repo, tx, {
        session: existing,
        action: body.action,
        actor,
        now: nowDate,
      });
      return { session };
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
