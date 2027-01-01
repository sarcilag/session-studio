import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROBLEM_TYPES } from '@mcp/shared';
import { DAY_MS, HOUR_MS, TEST_NOW, iso, setupTestApi, type TestApi } from './helpers';

const NORTHSTAR = { 'x-workspace-id': 'northstar', 'x-actor': 'Maya Chen' };
const HARBOR = { 'x-workspace-id': 'harbor', 'x-actor': 'Diego Ríos' };

function payload(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Spring SQL Workshop',
    description: 'Hands-on queries and window functions',
    track: 'data',
    capacity: 25,
    startsAt: iso(13 * DAY_MS),
    endsAt: iso(18 * DAY_MS),
    ...overrides,
  };
}

async function listSessions(
  api: TestApi,
  headers: Record<string, string>,
  query = '',
): Promise<{ items: Array<Record<string, unknown>>; nextCursor: string | null }> {
  const response = await request(api.app).get(`/api/v1/sessions${query}`).set(headers).expect(200);
  return response.body;
}

describe('Domain API', () => {
  let api: TestApi;

  afterEach(async () => {
    await api?.close();
  });

  describe('with seeded demo data', () => {
    beforeEach(async () => {
      api = await setupTestApi();
    });

    it('exposes a health endpoint on /health and /', async () => {
      const health = await request(api.app).get('/health').expect(200);
      expect(health.body).toEqual({ status: 'ok', service: 'api' });
      const root = await request(api.app).get('/').expect(200);
      expect(root.body).toEqual({ status: 'ok', service: 'api' });
    });

    it('rejects missing or unknown workspace context with RFC 9457 problems', async () => {
      const missing = await request(api.app).get('/api/v1/sessions').expect(400);
      expect(missing.headers['content-type']).toMatch(/application\/problem\+json/);
      expect(missing.body).toMatchObject({
        type: PROBLEM_TYPES.badRequest,
        title: 'Missing workspace context',
        status: 400,
        instance: '/api/v1/sessions',
      });
      expect(typeof missing.body.requestId).toBe('string');

      const unknown = await request(api.app)
        .get('/api/v1/sessions')
        .set('x-workspace-id', 'not-a-workspace')
        .expect(400);
      expect(unknown.body.title).toBe('Unknown workspace');
    });

    it('lists only the workspace sessions and reports a summary', async () => {
      const page = await listSessions(api, NORTHSTAR);
      expect(page.items).toHaveLength(5);
      expect(page.items.every((item) => item.workspaceId === 'northstar')).toBe(true);
      expect(page.items.map((item) => item.title)).not.toContain('Design Systems Bootcamp');

      const summary = await request(api.app)
        .get('/api/v1/sessions/summary')
        .set(NORTHSTAR)
        .expect(200);
      expect(summary.body).toEqual({
        total: 5,
        byStatus: { draft: 1, scheduled: 1, active: 1, ended: 1, cancelled: 1 },
      });
    });

    it('filters by status, track and full-text search', async () => {
      const active = await listSessions(api, NORTHSTAR, '?status=active');
      expect(active.items.map((item) => item.title)).toEqual(['Hands-on Analytics with SQL']);

      const product = await listSessions(api, NORTHSTAR, '?track=product');
      expect(product.items.map((item) => item.title).sort()).toEqual([
        'Product Discovery Sprint',
        'SQL Office Hours (pilot)',
      ]);

      const sql = await listSessions(api, NORTHSTAR, '?q=SQL');
      expect(sql.items.map((item) => item.title).sort()).toEqual([
        'Hands-on Analytics with SQL',
        'SQL Office Hours (pilot)',
      ]);

      const descriptionMatch = await listSessions(api, NORTHSTAR, '?q=assumptions');
      expect(descriptionMatch.items.map((item) => item.title)).toEqual([
        'Product Discovery Sprint',
      ]);
    });

    it('paginates with an opaque cursor and never duplicates items', async () => {
      const first = await listSessions(api, NORTHSTAR, '?limit=2');
      expect(first.items).toHaveLength(2);
      expect(first.nextCursor).toBeTruthy();

      const second = await listSessions(
        api,
        NORTHSTAR,
        `?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
      );
      expect(second.items).toHaveLength(2);
      expect(second.nextCursor).toBeTruthy();

      const third = await listSessions(
        api,
        NORTHSTAR,
        `?limit=2&cursor=${encodeURIComponent(second.nextCursor ?? '')}`,
      );
      expect(third.items).toHaveLength(1);
      expect(third.nextCursor).toBeNull();

      const ids = [...first.items, ...second.items, ...third.items].map((item) => item.id);
      expect(new Set(ids).size).toBe(5);
    });

    it('rejects malformed cursors and invalid list queries', async () => {
      const badCursor = await request(api.app)
        .get('/api/v1/sessions?cursor=not-a-cursor')
        .set(NORTHSTAR)
        .expect(400);
      expect(badCursor.body.title).toBe('Invalid pagination cursor');

      const badStatus = await request(api.app)
        .get('/api/v1/sessions?status=unknown')
        .set(NORTHSTAR)
        .expect(422);
      expect(badStatus.body.type).toBe(PROBLEM_TYPES.validation);
      expect(badStatus.body.errors[0]?.path).toBe('status');
    });

    it('returns session detail with its audit trail', async () => {
      const active = await listSessions(api, NORTHSTAR, '?status=active');
      const sessionId = active.items[0]?.id as string;

      const detail = await request(api.app)
        .get(`/api/v1/sessions/${sessionId}`)
        .set(NORTHSTAR)
        .expect(200);
      expect(detail.body.session.title).toBe('Hands-on Analytics with SQL');
      expect(detail.body.events.map((event: { type: string }) => event.type)).toEqual([
        'created',
        'published',
      ]);
      expect(detail.body.events[0].actor).toBe('Maya Chen');
    });

    it('hides other workspaces sessions and unknown ids behind 404', async () => {
      const active = await listSessions(api, NORTHSTAR, '?status=active');
      const northstarSessionId = active.items[0]?.id as string;

      const read = await request(api.app)
        .get(`/api/v1/sessions/${northstarSessionId}`)
        .set(HARBOR)
        .expect(404);
      expect(read.body.type).toBe(PROBLEM_TYPES.notFound);

      await request(api.app)
        .patch(`/api/v1/sessions/${northstarSessionId}`)
        .set(HARBOR)
        .send(payload())
        .expect(404);

      await request(api.app)
        .post(`/api/v1/sessions/${northstarSessionId}/actions`)
        .set(HARBOR)
        .send({ action: 'end' })
        .expect(404);

      const unknown = await request(api.app)
        .get('/api/v1/sessions/00000000-0000-4000-8000-000000000000')
        .set(NORTHSTAR)
        .expect(404);
      expect(unknown.body.title).toBe('Session not found');

      const malformed = await request(api.app)
        .get('/api/v1/sessions/not-a-uuid')
        .set(NORTHSTAR)
        .expect(404);
      expect(malformed.body.title).toBe('Session not found');

      const noRoute = await request(api.app).get('/api/v1/nope').set(NORTHSTAR).expect(404);
      expect(noRoute.body.type).toBe(PROBLEM_TYPES.notFound);
    });

    it('echoes the request id on responses and problems', async () => {
      const ok = await request(api.app)
        .get('/api/v1/sessions/summary')
        .set(NORTHSTAR)
        .set('x-request-id', 'req-abc-123')
        .expect(200);
      expect(ok.headers['x-request-id']).toBe('req-abc-123');

      const failure = await request(api.app)
        .get('/api/v1/sessions')
        .set('x-request-id', 'req-abc-123')
        .expect(400);
      expect(failure.body.requestId).toBe('req-abc-123');
      expect(failure.headers['x-request-id']).toBe('req-abc-123');
    });

    it('returns a problem document for malformed JSON bodies', async () => {
      const response = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .set('content-type', 'application/json')
        .send('{"title": ')
        .expect(400);
      expect(response.body).toMatchObject({
        type: PROBLEM_TYPES.badRequest,
        title: 'Malformed JSON body',
        status: 400,
      });
    });

    it('returns 422 with every invalid field at once', async () => {
      const response = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send({
          title: 'x',
          track: 'marketing',
          capacity: 700,
          startsAt: iso(10 * DAY_MS),
          endsAt: iso(DAY_MS),
        })
        .expect(422);

      expect(response.body.type).toBe(PROBLEM_TYPES.validation);
      const paths = (response.body.errors as Array<{ path: string }>).map((error) => error.path);
      expect(paths).toEqual(expect.arrayContaining(['title', 'track', 'capacity', 'endsAt']));
    });

    it('creates a draft, returns 201 + Location, and records the audit event', async () => {
      const created = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({ title: 'Draft only', startsAt: iso(20 * DAY_MS), endsAt: iso(25 * DAY_MS) }),
        )
        .expect(201);

      expect(created.headers.location).toBe(`/api/v1/sessions/${created.body.session.id}`);
      expect(created.body.session).toMatchObject({
        title: 'Draft only',
        status: 'draft',
        workspaceId: 'northstar',
        capacity: 25,
        endedAt: null,
      });

      const detail = await request(api.app)
        .get(`/api/v1/sessions/${created.body.session.id}`)
        .set(NORTHSTAR)
        .expect(200);
      expect(detail.body.events).toHaveLength(1);
      expect(detail.body.events[0]).toMatchObject({
        type: 'created',
        fromStatus: null,
        toStatus: 'draft',
        actor: 'Maya Chen',
      });
    });

    it('creates and schedules a session atomically when the window is valid', async () => {
      const created = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Spring Preview',
            startsAt: iso(13 * DAY_MS),
            endsAt: iso(18 * DAY_MS),
            intent: 'schedule',
          }),
        )
        .expect(201);

      expect(created.body.session.status).toBe('scheduled');
      const detail = await request(api.app)
        .get(`/api/v1/sessions/${created.body.session.id}`)
        .set(NORTHSTAR)
        .expect(200);
      expect(detail.body.events.map((event: { type: string }) => event.type)).toEqual([
        'created',
        'scheduled',
      ]);
    });

    it('rolls back the create when the requested intent overlaps another session', async () => {
      const before = await request(api.app)
        .get('/api/v1/sessions/summary')
        .set(NORTHSTAR)
        .expect(200);

      const conflict = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Overlap Attempt',
            startsAt: iso(DAY_MS),
            endsAt: iso(5 * DAY_MS),
            intent: 'schedule',
          }),
        )
        .expect(409);

      expect(conflict.body).toMatchObject({
        type: PROBLEM_TYPES.overlapConflict,
        title: 'Session overlaps another session',
      });
      expect(conflict.body.detail).toMatch(/Hands-on Analytics with SQL/);

      const after = await request(api.app)
        .get('/api/v1/sessions/summary')
        .set(NORTHSTAR)
        .expect(200);
      expect(after.body).toEqual(before.body);
      const leftovers = await listSessions(api, NORTHSTAR, '?q=Overlap');
      expect(leftovers.items).toHaveLength(0);
    });

    it('replays idempotent creates and rejects key reuse with a different payload', async () => {
      const body = payload({
        title: 'Idempotent Draft',
        startsAt: iso(20 * DAY_MS),
        endsAt: iso(25 * DAY_MS),
      });
      const key = 'idem-key-0001';

      const first = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .set('idempotency-key', key)
        .send(body)
        .expect(201);
      expect(first.headers['idempotency-replayed']).toBeUndefined();

      const replay = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .set('idempotency-key', key)
        .send(body)
        .expect(201);
      expect(replay.headers['idempotency-replayed']).toBe('true');
      expect(replay.body.session.id).toBe(first.body.session.id);

      const summary = await request(api.app)
        .get('/api/v1/sessions/summary')
        .set(NORTHSTAR)
        .expect(200);
      expect(summary.body.total).toBe(6);

      const conflict = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .set('idempotency-key', key)
        .send({ ...body, title: 'Different payload' })
        .expect(409);
      expect(conflict.body.type).toBe(PROBLEM_TYPES.idempotencyConflict);

      const shortKey = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .set('idempotency-key', 'short')
        .send(body)
        .expect(400);
      expect(shortKey.body.title).toBe('Invalid Idempotency-Key');
    });

    it('enforces state conflicts and lets an operator reschedule, publish or cancel', async () => {
      const scheduled = (await listSessions(api, NORTHSTAR, '?status=scheduled')).items[0];
      const scheduledId = scheduled?.id as string;

      const publishedFromScheduled = await request(api.app)
        .post(`/api/v1/sessions/${scheduledId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'publish' })
        .expect(409);
      expect(publishedFromScheduled.body.title).toBe('Session cannot be published');

      const unscheduled = await request(api.app)
        .post(`/api/v1/sessions/${scheduledId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'unschedule' })
        .expect(200);
      expect(unscheduled.body.session.status).toBe('draft');

      const rescheduled = await request(api.app)
        .post(`/api/v1/sessions/${scheduledId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'schedule' })
        .expect(200);
      expect(rescheduled.body.session.status).toBe('scheduled');

      const cancelled = await request(api.app)
        .post(`/api/v1/sessions/${scheduledId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'cancel' })
        .expect(200);
      expect(cancelled.body.session.status).toBe('cancelled');

      await request(api.app)
        .post(`/api/v1/sessions/${scheduledId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'cancel' })
        .expect(409);

      const draft = (await listSessions(api, NORTHSTAR, '?status=draft')).items[0];
      const draftId = draft?.id as string;
      const publishFutureDraft = await request(api.app)
        .post(`/api/v1/sessions/${draftId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'publish' })
        .expect(409);
      expect(publishFutureDraft.body.detail).toMatch(/starts in the future/);

      const active = (await listSessions(api, NORTHSTAR, '?status=active')).items[0];
      const activeId = active?.id as string;
      const ended = await request(api.app)
        .post(`/api/v1/sessions/${activeId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'end' })
        .expect(200);
      expect(ended.body.session.status).toBe('ended');
      expect(ended.body.session.endedAt).toBe(TEST_NOW.toISOString());

      const endAgain = await request(api.app)
        .post(`/api/v1/sessions/${activeId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'end' })
        .expect(409);
      expect(endAgain.body.type).toBe(PROBLEM_TYPES.stateConflict);
    });

    it('blocks scheduling an overlapping draft until its dates stop overlapping', async () => {
      // The seeded live data-track session runs from -2d to +12d. Drafts may overlap,
      // so creating this draft is allowed; scheduling it is not.
      const created = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({ title: 'Overlapping draft', startsAt: iso(DAY_MS), endsAt: iso(5 * DAY_MS) }),
        )
        .expect(201);
      const createdId = created.body.session.id as string;

      const blocked = await request(api.app)
        .post(`/api/v1/sessions/${createdId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'schedule' })
        .expect(409);
      expect(blocked.body.type).toBe(PROBLEM_TYPES.overlapConflict);
      expect(blocked.body.detail).toMatch(/Hands-on Analytics with SQL/);

      // Move the window to start exactly when the live session ends (touching is allowed).
      const shifted = await request(api.app)
        .patch(`/api/v1/sessions/${createdId}`)
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Overlapping draft',
            startsAt: iso(12 * DAY_MS),
            endsAt: iso(15 * DAY_MS),
          }),
        )
        .expect(200);
      expect(shifted.body.session.startsAt).toBe(iso(12 * DAY_MS));

      const allowed = await request(api.app)
        .post(`/api/v1/sessions/${createdId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'schedule' })
        .expect(200);
      expect(allowed.body.session.status).toBe('scheduled');
    });

    it('edits a draft and rejects editing non-drafts', async () => {
      const draft = (await listSessions(api, NORTHSTAR, '?status=draft')).items[0];
      const draftId = draft?.id as string;

      const updated = await request(api.app)
        .patch(`/api/v1/sessions/${draftId}`)
        .set(NORTHSTAR)
        .send(payload({ title: 'Updated draft title', capacity: 18 }))
        .expect(200);
      expect(updated.body.session).toMatchObject({
        title: 'Updated draft title',
        capacity: 18,
        status: 'draft',
      });

      const detail = await request(api.app)
        .get(`/api/v1/sessions/${draftId}`)
        .set(NORTHSTAR)
        .expect(200);
      const lastEvent = detail.body.events.at(-1);
      expect(lastEvent.type).toBe('updated');
      expect(lastEvent.note).toContain('title');
      expect(lastEvent.note).toContain('capacity');

      const scheduled = (await listSessions(api, NORTHSTAR, '?status=scheduled')).items[0];
      const locked = await request(api.app)
        .patch(`/api/v1/sessions/${scheduled?.id as string}`)
        .set(NORTHSTAR)
        .send(payload())
        .expect(409);
      expect(locked.body.title).toBe('Session is locked while scheduled');

      const invalid = await request(api.app)
        .patch(`/api/v1/sessions/${draftId}`)
        .set(NORTHSTAR)
        .send(payload({ capacity: 0 }))
        .expect(422);
      expect(invalid.body.type).toBe(PROBLEM_TYPES.validation);
    });

    it('reconciles scheduled and live sessions as time passes', async () => {
      const created = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Reconciliation Demo',
            track: 'product',
            startsAt: iso(2 * HOUR_MS),
            endsAt: iso(26 * HOUR_MS),
            intent: 'schedule',
          }),
        )
        .expect(201);
      const id = created.body.session.id as string;
      expect(created.body.session.status).toBe('scheduled');

      api.advance(3 * HOUR_MS);
      const activated = await request(api.app)
        .get(`/api/v1/sessions/${id}`)
        .set(NORTHSTAR)
        .expect(200);
      expect(activated.body.session.status).toBe('active');
      expect(activated.body.events.at(-1)).toMatchObject({
        type: 'activated',
        fromStatus: 'scheduled',
        toStatus: 'active',
        actor: 'system',
      });

      api.advance(30 * HOUR_MS);
      const ended = await request(api.app).get(`/api/v1/sessions/${id}`).set(NORTHSTAR).expect(200);
      expect(ended.body.session.status).toBe('ended');
      expect(ended.body.session.endedAt).toBe(iso(26 * HOUR_MS));
      expect(ended.body.events.at(-1)).toMatchObject({
        type: 'ended',
        fromStatus: 'active',
        toStatus: 'ended',
        actor: 'system',
        note: 'Window ended automatically',
      });
    });
  });

  describe('without seed data', () => {
    beforeEach(async () => {
      api = await setupTestApi({ seed: false });
    });

    it('publishes immediately when the requested intent is publish and the window contains now', async () => {
      const created = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(payload({ startsAt: iso(-HOUR_MS), endsAt: iso(DAY_MS), intent: 'publish' }))
        .expect(201);
      expect(created.body.session.status).toBe('active');

      const detail = await request(api.app)
        .get(`/api/v1/sessions/${created.body.session.id}`)
        .set(NORTHSTAR)
        .expect(200);
      expect(detail.body.events.map((event: { type: string }) => event.type)).toEqual([
        'created',
        'published',
      ]);
    });

    it('rejects publishing a window that has already ended', async () => {
      const response = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({
            startsAt: iso(-10 * DAY_MS),
            endsAt: iso(-DAY_MS),
            intent: 'publish',
          }),
        )
        .expect(409);
      expect(response.body.title).toBe('Session window has already ended');
    });

    it('rejects unknown action names with 422', async () => {
      const created = await request(api.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(payload())
        .expect(201);
      const response = await request(api.app)
        .post(`/api/v1/sessions/${created.body.session.id}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'launch-rocket' })
        .expect(422);
      expect(response.body.errors[0]?.path).toBe('action');
    });

    it('returns an empty summary with zeros for a workspace with no sessions', async () => {
      const summary = await request(api.app)
        .get('/api/v1/sessions/summary')
        .set(HARBOR)
        .expect(200);
      expect(summary.body).toEqual({
        total: 0,
        byStatus: { draft: 0, scheduled: 0, active: 0, ended: 0, cancelled: 0 },
      });
      const list = await listSessions(api, HARBOR);
      expect(list).toEqual({ items: [], nextCursor: null });
    });
  });
});
