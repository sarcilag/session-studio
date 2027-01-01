import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROBLEM_TYPES } from '@mcp/shared';
import {
  ATELIER,
  DAY_MS,
  LUMEN,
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

    it('exposes a health endpoint', async () => {
      const response = await request(bff.app).get('/health').expect(200);
      expect(response.body).toEqual({ status: 'ok', service: 'bff' });
    });

    it('returns the demo merchants from the catalog service', async () => {
      const response = await request(bff.app).get('/api/v1/merchants').expect(200);
      expect(response.body.merchants.map((merchant: { id: string }) => merchant.id)).toEqual([
        'lumen',
        'atelier',
      ]);
    });

    it('builds a session with merchant, eligible categories and feature flags', async () => {
      const response = await request(bff.app).get('/api/v1/session').expect(200);
      expect(response.body.merchant).toMatchObject({
        id: 'lumen',
        name: 'Lumen Home & Tech',
        operator: { name: 'Maya Chen' },
      });
      expect(response.body.categories.map((category: { id: string }) => category.id)).toEqual([
        'electronics',
        'home',
      ]);
      expect(response.body.features).toEqual({ scheduling: true });
      expect(response.body.meta.degraded).toEqual([]);
      expect(response.body.meta.generatedAt).toBe(TEST_NOW.toISOString());
    });

    it('rejects unknown demo merchants with a helpful 400 problem', async () => {
      const response = await request(bff.app)
        .get('/api/v1/session')
        .set('x-demo-merchant', 'ghost-store')
        .expect(400);
      expect(response.body.type).toBe(PROBLEM_TYPES.badRequest);
      expect(response.body.detail).toContain('lumen, atelier');
      expect(response.body.requestId).toBe(response.headers['x-request-id']);
    });

    it('aggregates the dashboard in one call', async () => {
      const response = await request(bff.app).get('/api/v1/dashboard').set(LUMEN).expect(200);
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
        title: 'Winter Audio Drop',
        categoryInfo: { id: 'electronics', label: 'Electronics' },
      });
      expect(response.body.upcoming).toHaveLength(1);
      expect(response.body.upcoming[0].title).toBe('Smart Home Refresh');
      expect(response.body.features).toEqual({ scheduling: true });
      expect(response.body.meta.degraded).toEqual([]);
    });

    it('uses category metadata from the catalog service when available', async () => {
      await bff.close();
      bff = await setupTestBff({ catalogLabelPrefix: 'Catalog · ' });
      const response = await request(bff.app).get('/api/v1/dashboard').set(LUMEN).expect(200);
      expect(response.body.live[0].categoryInfo.label).toBe('Catalog · Electronics');
    });

    it('degrades gracefully when the catalog service is down', async () => {
      bff.flags.catalogDown = true;

      const session = await request(bff.app).get('/api/v1/session').set(LUMEN).expect(200);
      expect(session.body.merchant.name).toBe('Lumen Home & Tech');
      expect(session.body.categories).toHaveLength(2);
      expect(session.body.meta.degraded).toEqual(['catalog']);

      const dashboard = await request(bff.app).get('/api/v1/dashboard').set(LUMEN).expect(200);
      expect(dashboard.body.meta.degraded).toEqual(['catalog']);
      expect(dashboard.body.live[0].categoryInfo.label).toBe('Electronics');
      expect(dashboard.body.summary.total).toBe(5);

      const merchants = await request(bff.app).get('/api/v1/merchants').expect(200);
      expect(merchants.body.merchants).toHaveLength(2);
    });

    it('forwards list filters and wraps items with category info', async () => {
      const response = await request(bff.app)
        .get('/api/v1/campaigns?status=active')
        .set(LUMEN)
        .expect(200);
      expect(response.body.items).toHaveLength(1);
      expect(response.body.items[0]).toMatchObject({
        title: 'Winter Audio Drop',
        categoryInfo: { id: 'electronics' },
      });
      expect(response.body.meta.degraded).toEqual([]);

      const invalid = await request(bff.app)
        .get('/api/v1/campaigns?status=unknown')
        .set(LUMEN)
        .expect(422);
      expect(invalid.body.type).toBe(PROBLEM_TYPES.validation);
      expect(invalid.body.errors[0].path).toBe('status');
    });

    it('returns detail with audit trail and preserves downstream 404s', async () => {
      const list = await request(bff.app).get('/api/v1/campaigns?status=active').set(LUMEN);
      const id = list.body.items[0].id as string;

      const detail = await request(bff.app).get(`/api/v1/campaigns/${id}`).set(LUMEN).expect(200);
      expect(detail.body.campaign.categoryInfo.label).toBe('Electronics');
      expect(detail.body.events.map((event: { type: string }) => event.type)).toEqual([
        'created',
        'published',
      ]);

      const forbidden = await request(bff.app)
        .get(`/api/v1/campaigns/${id}`)
        .set(ATELIER)
        .expect(404);
      expect(forbidden.body.type).toBe(PROBLEM_TYPES.notFound);
      expect(forbidden.body.requestId).toBe(forbidden.headers['x-request-id']);

      const summaryAlias = await request(bff.app)
        .get('/api/v1/campaigns/summary')
        .set(LUMEN)
        .expect(404);
      expect(summaryAlias.body.title).toBe('Not found');
    });

    it('creates campaigns and forwards Idempotency-Key semantics', async () => {
      const body = payload({
        title: 'Idempotent via BFF',
        startsAt: iso(20 * DAY_MS),
        endsAt: iso(25 * DAY_MS),
      });
      const first = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .set('idempotency-key', 'bff-idem-0001')
        .send(body)
        .expect(201);
      expect(first.headers.location).toBe(`/api/v1/campaigns/${first.body.campaign.id}`);
      expect(first.headers['idempotency-replayed']).toBeUndefined();
      expect(first.body.campaign.categoryInfo).toMatchObject({ id: 'electronics' });

      const replay = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .set('idempotency-key', 'bff-idem-0001')
        .send(body)
        .expect(201);
      expect(replay.headers['idempotency-replayed']).toBe('true');
      expect(replay.body.campaign.id).toBe(first.body.campaign.id);

      const conflict = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .set('idempotency-key', 'bff-idem-0001')
        .send({ ...body, title: 'Other title' })
        .expect(409);
      expect(conflict.body.type).toBe(PROBLEM_TYPES.idempotencyConflict);
    });

    it('forwards validation errors, state conflicts and edits', async () => {
      const invalid = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .send(payload({ discountValue: 500 }))
        .expect(422);
      expect(invalid.body.type).toBe(PROBLEM_TYPES.validation);

      const created = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .send(
          payload({
            title: 'Editable draft',
            startsAt: iso(20 * DAY_MS),
            endsAt: iso(25 * DAY_MS),
          }),
        )
        .expect(201);
      const id = created.body.campaign.id as string;

      const updated = await request(bff.app)
        .patch(`/api/v1/campaigns/${id}`)
        .set(LUMEN)
        .send(
          payload({
            title: 'Edited via BFF',
            startsAt: iso(20 * DAY_MS),
            endsAt: iso(25 * DAY_MS),
          }),
        )
        .expect(200);
      expect(updated.body.campaign.title).toBe('Edited via BFF');

      const scheduled = (
        await request(bff.app).get('/api/v1/campaigns?status=scheduled').set(LUMEN)
      ).body.items[0];
      const locked = await request(bff.app)
        .patch(`/api/v1/campaigns/${scheduled.id}`)
        .set(LUMEN)
        .send(payload())
        .expect(409);
      expect(locked.body.type).toBe(PROBLEM_TYPES.stateConflict);
    });

    it('schedules and publishes through the actions endpoint', async () => {
      const draft = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .send(
          payload({
            title: 'Future launch',
            startsAt: iso(13 * DAY_MS),
            endsAt: iso(18 * DAY_MS),
          }),
        )
        .expect(201);
      const draftId = draft.body.campaign.id as string;

      const scheduled = await request(bff.app)
        .post(`/api/v1/campaigns/${draftId}/actions`)
        .set(LUMEN)
        .send({ action: 'schedule' })
        .expect(200);
      expect(scheduled.body.campaign.status).toBe('scheduled');
      expect(scheduled.body.campaign.categoryInfo).toBeDefined();

      const liveDraft = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .send(
          payload({
            title: 'Publish today',
            category: 'home',
            startsAt: iso(-3_600_000),
            endsAt: iso(DAY_MS),
          }),
        )
        .expect(201);
      const published = await request(bff.app)
        .post(`/api/v1/campaigns/${liveDraft.body.campaign.id}/actions`)
        .set(LUMEN)
        .send({ action: 'publish' })
        .expect(200);
      expect(published.body.campaign.status).toBe('active');
    });

    it('serves the storefront with live campaigns only', async () => {
      const lumen = await request(bff.app).get('/api/v1/storefront').set(LUMEN).expect(200);
      expect(lumen.body.campaigns.map((campaign: { title: string }) => campaign.title)).toEqual([
        'Winter Audio Drop',
      ]);
      expect(lumen.body.campaigns[0].categoryInfo.label).toBe('Electronics');

      const atelier = await request(bff.app).get('/api/v1/storefront').set(ATELIER).expect(200);
      expect(atelier.body.merchant.name).toBe('Atelier Norte');
      expect(atelier.body.campaigns.map((campaign: { title: string }) => campaign.title)).toEqual([
        'New Season Edit',
      ]);
    });

    it('returns 502 problem details when the domain API is unreachable', async () => {
      bff.flags.apiDown = true;
      const response = await request(bff.app).get('/api/v1/dashboard').set(LUMEN).expect(502);
      expect(response.body).toMatchObject({
        type: PROBLEM_TYPES.upstreamUnavailable,
        status: 502,
      });
      expect(response.body.requestId).toBe(response.headers['x-request-id']);
    });

    it('returns a problem document for malformed JSON and unknown routes', async () => {
      const malformed = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .set('content-type', 'application/json')
        .send('{"title": ')
        .expect(400);
      expect(malformed.body.title).toBe('Malformed JSON body');

      const unknown = await request(bff.app).get('/api/v1/does-not-exist').set(LUMEN).expect(404);
      expect(unknown.body.type).toBe(PROBLEM_TYPES.notFound);
    });
  });

  describe('with scheduling disabled (dark launch)', () => {
    beforeEach(async () => {
      bff = await setupTestBff({ featureScheduling: false });
    });

    it('advertises the flag in the session and dashboard payloads', async () => {
      const session = await request(bff.app).get('/api/v1/session').set(LUMEN).expect(200);
      expect(session.body.features).toEqual({ scheduling: false });
      const dashboard = await request(bff.app).get('/api/v1/dashboard').set(LUMEN).expect(200);
      expect(dashboard.body.features).toEqual({ scheduling: false });
    });

    it('blocks scheduling with a 403 feature-disabled problem but still allows drafts and publishing', async () => {
      const futureDraft = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .send(
          payload({
            title: 'Blocked schedule',
            startsAt: iso(13 * DAY_MS),
            endsAt: iso(18 * DAY_MS),
          }),
        )
        .expect(201);
      const futureId = futureDraft.body.campaign.id as string;

      const blocked = await request(bff.app)
        .post(`/api/v1/campaigns/${futureId}/actions`)
        .set(LUMEN)
        .send({ action: 'schedule' })
        .expect(403);
      expect(blocked.body).toMatchObject({
        type: PROBLEM_TYPES.featureDisabled,
        title: 'Scheduling is not enabled yet',
        status: 403,
      });

      const stillDraft = await request(bff.app)
        .get(`/api/v1/campaigns/${futureId}`)
        .set(LUMEN)
        .expect(200);
      expect(stillDraft.body.campaign.status).toBe('draft');

      const liveDraft = await request(bff.app)
        .post('/api/v1/campaigns')
        .set(LUMEN)
        .send(
          payload({
            title: 'Publish with flag off',
            category: 'home',
            startsAt: iso(-3_600_000),
            endsAt: iso(DAY_MS),
          }),
        )
        .expect(201);
      const published = await request(bff.app)
        .post(`/api/v1/campaigns/${liveDraft.body.campaign.id}/actions`)
        .set(LUMEN)
        .send({ action: 'publish' })
        .expect(200);
      expect(published.body.campaign.status).toBe('active');
    });
  });
});
