import net from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../src/app';
import { migrate } from '../src/db';
import { postgresDatabase } from '../src/pgDatabase';
import { seedDemoData } from '../src/seed';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const silentLogger = { info: () => undefined, error: () => undefined };

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (!address || typeof address === 'string') {
        probe.close();
        reject(new Error('Could not allocate a local port'));
        return;
      }
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
}

describe('node-postgres adapter', () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) await close().catch(() => undefined);
    }
  });

  it('serves the domain API over the PostgreSQL wire protocol', async () => {
    const pglite = new PGlite();
    const port = await freePort();
    const server = new PGLiteSocketServer({ db: pglite, port, host: '127.0.0.1' });
    await server.start();
    closers.push(() => server.stop());

    const db = postgresDatabase(`postgresql://postgres:postgres@127.0.0.1:${port}/postgres`, {
      max: 2,
    });
    closers.push(() => db.close());

    await migrate(db);
    expect(await seedDemoData(db, NOW)).toBe(true);
    expect(await seedDemoData(db, NOW)).toBe(false);

    const app = createApiApp({ db, now: () => NOW, logger: silentLogger });
    const list = await request(app)
      .get('/api/v1/sessions?limit=10')
      .set('X-Workspace-Id', 'northstar');
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBe(5);

    // Transaction commit: create a draft through the HTTP handler.
    const created = await request(app)
      .post('/api/v1/sessions')
      .set('X-Workspace-Id', 'northstar')
      .set('X-Actor', 'Maya Chen')
      .set('Idempotency-Key', 'pg-adapter-test-0001')
      .send({
        title: 'Window Functions Deep Dive',
        description: 'Hands-on SQL workshop for analysts',
        track: 'data',
        capacity: 25,
        startsAt: '2027-05-03T13:00:00.000Z',
        endsAt: '2027-05-04T21:00:00.000Z',
        intent: 'draft',
      });
    expect(created.status).toBe(201);
    expect(created.body.session.title).toBe('Window Functions Deep Dive');

    // Idempotent replay reads the stored response from PostgreSQL.
    const replay = await request(app)
      .post('/api/v1/sessions')
      .set('X-Workspace-Id', 'northstar')
      .set('X-Actor', 'Maya Chen')
      .set('Idempotency-Key', 'pg-adapter-test-0001')
      .send({
        title: 'Window Functions Deep Dive',
        description: 'Hands-on SQL workshop for analysts',
        track: 'data',
        capacity: 25,
        startsAt: '2027-05-03T13:00:00.000Z',
        endsAt: '2027-05-04T21:00:00.000Z',
        intent: 'draft',
      });
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotency-replayed']).toBe('true');

    // Transaction rollback: cancelling an active session fails inside the transaction.
    const active = await request(app)
      .get('/api/v1/sessions?status=active')
      .set('X-Workspace-Id', 'northstar');
    const activeId = (active.body.items as Array<{ id: string }>)[0]?.id;
    expect(activeId).toBeTruthy();
    const rejected = await request(app)
      .post(`/api/v1/sessions/${activeId}/actions`)
      .set('X-Workspace-Id', 'northstar')
      .send({ action: 'cancel' });
    expect(rejected.status).toBe(409);
    expect(rejected.body.type).toContain('state-conflict');

    const stillActive = await request(app)
      .get(`/api/v1/sessions/${activeId}`)
      .set('X-Workspace-Id', 'northstar');
    expect(stillActive.status).toBe(200);
    expect(stillActive.body.session.status).toBe('active');
  });
});
