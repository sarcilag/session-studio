import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROBLEM_TYPES } from '@mcp/shared';
import {
  HARBOR,
  DAY_MS,
  NORTHSTAR,
  TEST_NOW,
  iso,
  payload,
  setupTestBff,
  type TestBff,
} from './helpers';

describe('BFF', () => {
  let bff: TestBff;

  afterEach(async () => {
    await bff?.close();
  });

  describe('with scheduling enabled', () => {
    beforeEach(async () => {
      bff = await setupTestBff();
    });

    it('exposes health endpoints on /health and /', async () => {
      const health = await request(bff.app).get('/health').expect(200);
      expect(health.body).toEqual({ status: 'ok', service: 'bff' });
      const root = await request(bff.app).get('/').expect(200);
      expect(root.body).toEqual({ status: 'ok', service: 'bff' });
    });

    it('returns the demo workspaces from the catalog service', async () => {
      const response = await request(bff.app).get('/api/v1/workspaces').expect(200);
      expect(response.body.workspaces.map((workspace: { id: string }) => workspace.id)).toEqual([
        'northstar',
        'harbor',
      ]);
    });

    it('builds a workspace context with eligible tracks and feature flags', async () => {
      const response = await request(bff.app).get('/api/v1/workspace').expect(200);
      expect(response.body.workspace).toMatchObject({
        id: 'northstar',
        name: 'Northstar Academy',
        operator: { name: 'Maya Chen' },
      });
      expect(response.body.tracks.map((track: { id: string }) => track.id)).toEqual([
        'data',
        'product',
      ]);
      expect(response.body.features).toEqual({ scheduling: true });
      expect(response.body.meta.degraded).toEqual([]);
      expect(response.body.meta.generatedAt).toBe(TEST_NOW.toISOString());
    });

    it('rejects unknown demo workspaces with a helpful 400 problem', async () => {
      const response = await request(bff.app)
        .get('/api/v1/workspace')
        .set('x-demo-workspace', 'ghost-academy')
        .expect(400);
      expect(response.body.type).toBe(PROBLEM_TYPES.badRequest);
      expect(response.body.detail).toContain('northstar, harbor');
      expect(response.body.requestId).toBe(response.headers['x-request-id']);
    });

    it('aggregates the dashboard in one call', async () => {
      const response = await request(bff.app).get('/api/v1/dashboard').set(NORTHSTAR).expect(200);
      expect(response.body.summary.total).toBe(5);
      expect(response.body.summary.byStatus).toEqual({
        draft: 1,
        scheduled: 1,
        active: 1,
        ended: 1,
        cancelled: 1,
      });
      expect(response.body.live).toHaveLength(1);
      expect(response.body.live[0]).toMatchObject({
        title: 'Hands-on Analytics with SQL',
        capacity: 40,
        trackInfo: { id: 'data', label: 'Data & AI' },
      });
      expect(response.body.upcoming).toHaveLength(1);
      expect(response.body.upcoming[0].title).toBe('Product Discovery Sprint');
      expect(response.body.features).toEqual({ scheduling: true });
      expect(response.body.meta.degraded).toEqual([]);
    });

    it('uses track metadata from the catalog service when available', async () => {
      await bff.close();
      bff = await setupTestBff({ catalogLabelPrefix: 'Catalog · ' });
      const response = await request(bff.app).get('/api/v1/dashboard').set(NORTHSTAR).expect(200);
      expect(response.body.live[0].trackInfo.label).toBe('Catalog · Data & AI');
    });

    it('degrades gracefully when the catalog service is down', async () => {
      bff.flags.catalogDown = true;

      const context = await request(bff.app).get('/api/v1/workspace').set(NORTHSTAR).expect(200);
      expect(context.body.workspace.name).toBe('Northstar Academy');
      expect(context.body.tracks).toHaveLength(2);
      expect(context.body.meta.degraded).toEqual(['catalog']);

      const dashboard = await request(bff.app).get('/api/v1/dashboard').set(NORTHSTAR).expect(200);
      expect(dashboard.body.meta.degraded).toEqual(['catalog']);
      expect(dashboard.body.live[0].trackInfo.label).toBe('Data & AI');
      expect(dashboard.body.summary.total).toBe(5);

      const workspaces = await request(bff.app).get('/api/v1/workspaces').expect(200);
      expect(workspaces.body.workspaces).toHaveLength(2);
    });

    it('forwards list filters and wraps items with track info', async () => {
      const response = await request(bff.app)
        .get('/api/v1/sessions?status=active')
        .set(NORTHSTAR)
        .expect(200);
      expect(response.body.items).toHaveLength(1);
      expect(response.body.items[0]).toMatchObject({
        title: 'Hands-on Analytics with SQL',
        trackInfo: { id: 'data' },
      });
      expect(response.body.meta.degraded).toEqual([]);

      const invalid = await request(bff.app)
        .get('/api/v1/sessions?status=unknown')
        .set(NORTHSTAR)
        .expect(422);
      expect(invalid.body.type).toBe(PROBLEM_TYPES.validation);
      expect(invalid.body.errors[0].path).toBe('status');
    });

    it('returns detail with audit trail and preserves downstream 404s', async () => {
      const list = await request(bff.app).get('/api/v1/sessions?status=active').set(NORTHSTAR);
      const id = list.body.items[0].id as string;

      const detail = await request(bff.app)
        .get(`/api/v1/sessions/${id}`)
        .set(NORTHSTAR)
        .expect(200);
      expect(detail.body.session.trackInfo.label).toBe('Data & AI');
      expect(detail.body.events.map((event: { type: string }) => event.type)).toEqual([
        'created',
        'published',
      ]);

      const forbidden = await request(bff.app)
        .get(`/api/v1/sessions/${id}`)
        .set(HARBOR)
        .expect(404);
      expect(forbidden.body.type).toBe(PROBLEM_TYPES.notFound);
      expect(forbidden.body.requestId).toBe(forbidden.headers['x-request-id']);

      const summaryAlias = await request(bff.app)
        .get('/api/v1/sessions/summary')
        .set(NORTHSTAR)
        .expect(404);
      expect(summaryAlias.body.title).toBe('Not found');
    });

    it('creates sessions and forwards Idempotency-Key semantics', async () => {
      const body = payload({
        title: 'Idempotent via BFF',
        startsAt: iso(20 * DAY_MS),
        endsAt: iso(25 * DAY_MS),
      });
      const first = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .set('idempotency-key', 'bff-idem-0001')
        .send(body)
        .expect(201);
      expect(first.headers.location).toBe(`/api/v1/sessions/${first.body.session.id}`);
      expect(first.headers['idempotency-replayed']).toBeUndefined();
      expect(first.body.session.trackInfo).toMatchObject({ id: 'data' });

      const replay = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .set('idempotency-key', 'bff-idem-0001')
        .send(body)
        .expect(201);
      expect(replay.headers['idempotency-replayed']).toBe('true');
      expect(replay.body.session.id).toBe(first.body.session.id);

      const conflict = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .set('idempotency-key', 'bff-idem-0001')
        .send({ ...body, title: 'Other title' })
        .expect(409);
      expect(conflict.body.type).toBe(PROBLEM_TYPES.idempotencyConflict);
    });

    it('forwards validation errors, state conflicts and edits', async () => {
      const invalid = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(payload({ capacity: 900 }))
        .expect(422);
      expect(invalid.body.type).toBe(PROBLEM_TYPES.validation);

      const created = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Editable draft',
            startsAt: iso(20 * DAY_MS),
            endsAt: iso(25 * DAY_MS),
          }),
        )
        .expect(201);
      const id = created.body.session.id as string;

      const updated = await request(bff.app)
        .patch(`/api/v1/sessions/${id}`)
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Edited via BFF',
            startsAt: iso(20 * DAY_MS),
            endsAt: iso(25 * DAY_MS),
          }),
        )
        .expect(200);
      expect(updated.body.session.title).toBe('Edited via BFF');

      const scheduled = (
        await request(bff.app).get('/api/v1/sessions?status=scheduled').set(NORTHSTAR)
      ).body.items[0];
      const locked = await request(bff.app)
        .patch(`/api/v1/sessions/${scheduled.id}`)
        .set(NORTHSTAR)
        .send(payload())
        .expect(409);
      expect(locked.body.type).toBe(PROBLEM_TYPES.stateConflict);
    });

    it('schedules and publishes through the actions endpoint', async () => {
      const draft = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Future launch',
            startsAt: iso(13 * DAY_MS),
            endsAt: iso(18 * DAY_MS),
          }),
        )
        .expect(201);
      const draftId = draft.body.session.id as string;

      const scheduled = await request(bff.app)
        .post(`/api/v1/sessions/${draftId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'schedule' })
        .expect(200);
      expect(scheduled.body.session.status).toBe('scheduled');
      expect(scheduled.body.session.trackInfo).toBeDefined();

      const liveDraft = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Publish today',
            track: 'product',
            capacity: 30,
            startsAt: iso(-3_600_000),
            endsAt: iso(DAY_MS),
          }),
        )
        .expect(201);
      const published = await request(bff.app)
        .post(`/api/v1/sessions/${liveDraft.body.session.id}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'publish' })
        .expect(200);
      expect(published.body.session.status).toBe('active');
    });

    it('serves the public schedule with live sessions only', async () => {
      const northstar = await request(bff.app).get('/api/v1/schedule').set(NORTHSTAR).expect(200);
      expect(northstar.body.sessions.map((session: { title: string }) => session.title)).toEqual([
        'Hands-on Analytics with SQL',
      ]);
      expect(northstar.body.sessions[0].trackInfo.label).toBe('Data & AI');

      const harbor = await request(bff.app).get('/api/v1/schedule').set(HARBOR).expect(200);
      expect(harbor.body.workspace.name).toBe('Harbor Design Lab');
      expect(harbor.body.sessions.map((session: { title: string }) => session.title)).toEqual([
        'Design Systems Bootcamp',
      ]);
    });

    it('returns 502 problem details when the domain API is unreachable', async () => {
      bff.flags.apiDown = true;
      const response = await request(bff.app).get('/api/v1/dashboard').set(NORTHSTAR).expect(502);
      expect(response.body).toMatchObject({
        type: PROBLEM_TYPES.upstreamUnavailable,
        status: 502,
      });
      expect(response.body.requestId).toBe(response.headers['x-request-id']);
    });

    it('returns a problem document for malformed JSON and unknown routes', async () => {
      const malformed = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .set('content-type', 'application/json')
        .send('{"title": ')
        .expect(400);
      expect(malformed.body.title).toBe('Malformed JSON body');

      const unknown = await request(bff.app)
        .get('/api/v1/does-not-exist')
        .set(NORTHSTAR)
        .expect(404);
      expect(unknown.body.type).toBe(PROBLEM_TYPES.notFound);
    });
  });

  describe('with scheduling disabled (dark launch)', () => {
    beforeEach(async () => {
      bff = await setupTestBff({ featureScheduling: false });
    });

    it('advertises the flag in the workspace context and dashboard payloads', async () => {
      const context = await request(bff.app).get('/api/v1/workspace').set(NORTHSTAR).expect(200);
      expect(context.body.features).toEqual({ scheduling: false });
      const dashboard = await request(bff.app).get('/api/v1/dashboard').set(NORTHSTAR).expect(200);
      expect(dashboard.body.features).toEqual({ scheduling: false });
    });

    it('blocks scheduling with a 403 feature-disabled problem but still allows drafts and publishing', async () => {
      const futureDraft = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Blocked schedule',
            startsAt: iso(13 * DAY_MS),
            endsAt: iso(18 * DAY_MS),
          }),
        )
        .expect(201);
      const futureId = futureDraft.body.session.id as string;

      const blocked = await request(bff.app)
        .post(`/api/v1/sessions/${futureId}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'schedule' })
        .expect(403);
      expect(blocked.body).toMatchObject({
        type: PROBLEM_TYPES.featureDisabled,
        title: 'Scheduling is not enabled yet',
        status: 403,
      });

      const stillDraft = await request(bff.app)
        .get(`/api/v1/sessions/${futureId}`)
        .set(NORTHSTAR)
        .expect(200);
      expect(stillDraft.body.session.status).toBe('draft');

      const liveDraft = await request(bff.app)
        .post('/api/v1/sessions')
        .set(NORTHSTAR)
        .send(
          payload({
            title: 'Publish with flag off',
            track: 'product',
            startsAt: iso(-3_600_000),
            endsAt: iso(DAY_MS),
          }),
        )
        .expect(201);
      const published = await request(bff.app)
        .post(`/api/v1/sessions/${liveDraft.body.session.id}/actions`)
        .set(NORTHSTAR)
        .send({ action: 'publish' })
        .expect(200);
      expect(published.body.session.status).toBe('active');
    });
  });
});
