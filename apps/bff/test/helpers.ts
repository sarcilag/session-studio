import type { AddressInfo } from 'node:net';
import express, { type Express } from 'express';
import { PGlite } from '@electric-sql/pglite';
import { CATEGORIES, MERCHANTS, type CategoryInfo } from '@mcp/shared';
import { createApiApp } from '../../api/src/app';
import { migrate } from '../../api/src/db';
import { seedDemoData } from '../../api/src/seed';
import { createBffApp } from '../src/app';
import type { FetchLike } from '../src/clients';

export const TEST_NOW = new Date('2027-03-10T12:00:00.000Z');
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

export const LUMEN = { 'x-demo-merchant': 'lumen' };
export const ATELIER = { 'x-demo-merchant': 'atelier' };

export function iso(offsetMsFromNow: number, base: Date = TEST_NOW): string {
  return new Date(base.getTime() + offsetMsFromNow).toISOString();
}

export function payload(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Spring Audio Sale',
    description: '20% off audio',
    category: 'electronics',
    discountType: 'percentage',
    discountValue: 20,
    startsAt: iso(DAY_MS),
    endsAt: iso(10 * DAY_MS),
    ...overrides,
  };
}

export function createCatalogStubApp(options: { labelPrefix?: string } = {}): Express {
  const app = express();
  const merchants = MERCHANTS.map((merchant) => ({
    ...merchant,
    operator: { ...merchant.operator },
    categoryDetails: merchant.categories.map((categoryId) => {
      const category = CATEGORIES.find((item) => item.id === categoryId) as CategoryInfo;
      return { ...category, label: `${options.labelPrefix ?? ''}${category.label}` };
    }),
  }));

  app.get('/catalog/merchants', (_req, res) => {
    res.json({
      merchants: merchants.map(({ id, name, tagline, initials, accent }) => ({
        id,
        name,
        tagline,
        initials,
        accent,
      })),
    });
  });

  app.get('/catalog/merchants/:merchantId', (req, res) => {
    const merchant = merchants.find((item) => item.id === req.params.merchantId);
    if (!merchant) {
      res.status(404).json({
        type: 'https://github.com/sarcilag/merchant-campaign-portal/blob/main/docs/api.md#not-found',
        title: 'Merchant not found',
        status: 404,
        detail: `No catalog entry exists for merchant "${req.params.merchantId}".`,
      });
      return;
    }
    res.json({ merchant });
  });

  return app;
}

export function listen(app: Express): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

export interface TestBff {
  app: Express;
  flags: { catalogDown: boolean; apiDown: boolean };
  now(): Date;
  advance(ms: number): void;
  close(): Promise<void>;
}

export async function setupTestBff(
  options: { featureScheduling?: boolean; catalogLabelPrefix?: string } = {},
): Promise<TestBff> {
  const db = new PGlite();
  await migrate(db);
  await seedDemoData(db, TEST_NOW);
  let current = new Date(TEST_NOW.getTime());
  const nowDate = () => new Date(current.getTime());

  const apiApp = createApiApp({ db, now: nowDate });
  const apiServer = await listen(apiApp);
  const catalogServer = await listen(
    createCatalogStubApp({ labelPrefix: options.catalogLabelPrefix }),
  );

  const flags = { catalogDown: false, apiDown: false };
  const fetchImpl: FetchLike = async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (flags.apiDown && url.startsWith(apiServer.url)) throw new TypeError('fetch failed');
    if (flags.catalogDown && url.startsWith(catalogServer.url)) throw new TypeError('fetch failed');
    return fetch(input, init);
  };

  const app = createBffApp({
    apiBaseUrl: apiServer.url,
    catalogBaseUrl: catalogServer.url,
    featureScheduling: options.featureScheduling ?? true,
    fetchImpl,
    now: nowDate,
  });

  return {
    app,
    flags,
    now: nowDate,
    advance(ms: number) {
      current = new Date(current.getTime() + ms);
    },
    async close() {
      await apiServer.close();
      await catalogServer.close();
      await db.close();
    },
  };
}
