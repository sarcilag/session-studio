/**
 * Backend host: runs the simulated catalog, the domain API and the BFF inside
 * ONE Node.js process (three Express apps on loopback ports). This keeps the
 * footprint small enough for a single free 512 MB web service while preserving
 * the exact same service boundaries and HTTP contracts used in development.
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import dotenv from 'dotenv';
import pino from 'pino';
import { createCatalogApp } from '../../catalog-sim/src/app';
import { createApiApp } from '../../api/src/app';
import { migrate } from '../../api/src/db';
import { seedDemoData } from '../../api/src/seed';
import { createBffApp } from '../../bff/src/app';

dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });

const HOST = '127.0.0.1';
const ports = {
  catalog: Number(process.env.CATALOG_PORT ?? 4003),
  api: Number(process.env.API_PORT ?? 4001),
  bff: Number(process.env.BFF_PORT ?? 4002),
};
const featureScheduling = process.env.FEATURE_SCHEDULING !== 'false';
const dataDir = path.resolve(process.cwd(), process.env.PGLITE_DATA_DIR ?? '.data/pg');

const logger = pino({ level: process.env.LOG_LEVEL ?? 'info', name: 'backend' });
const log = {
  info: (payload: Record<string, unknown>, message?: string) => logger.info(payload, message),
  error: (payload: Record<string, unknown>, message?: string) => logger.error(payload, message),
};

async function main(): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  const db = new PGlite(dataDir);
  await migrate(db);
  const seeded = await seedDemoData(db, new Date());
  log.info({ dataDir, seeded }, 'Database ready');

  const catalogApp = createCatalogApp();
  const apiApp = createApiApp({ db, logger: log });
  const bffApp = createBffApp({
    apiBaseUrl: process.env.API_BASE_URL ?? `http://${HOST}:${ports.api}`,
    catalogBaseUrl: process.env.CATALOG_BASE_URL ?? `http://${HOST}:${ports.catalog}`,
    featureScheduling,
    logger: log,
  });

  const catalogServer = catalogApp.listen(ports.catalog, HOST);
  const apiServer = apiApp.listen(ports.api, HOST);
  const bffServer = bffApp.listen(ports.bff, HOST);
  log.info(
    { catalogPort: ports.catalog, apiPort: ports.api, bffPort: ports.bff, featureScheduling },
    'Backend services listening (loopback only)',
  );

  const shutdown = (signal: string) => {
    log.info({ signal }, 'Shutting down backend host');
    catalogServer.close();
    apiServer.close();
    bffServer.close();
    void db.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  log.error({ err: error }, 'Backend host failed to start');
  process.exit(1);
});
