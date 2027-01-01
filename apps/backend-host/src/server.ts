/**
 * Backend host: runs everything except the UI build inside ONE Node.js process.
 *
 * - Development (`npm run dev`): catalog (4003), domain API (4001) and BFF (4002)
 *   listen on loopback; Next.js dev server (separate process) serves the UI.
 * - Deployed (`SERVE_WEB=1`, `npm run start:prod`): the same process also serves
 *   the static Next.js export (`apps/web/out`) on the public `PORT`, mounts the
 *   BFF at `/backend`, and keeps catalog + API on loopback. That is ONE Node
 *   process total, which keeps the demo inside a 512 MB free instance.
 *
 * The three Express apps and their HTTP contracts are identical in both modes.
 */
import type { Server } from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import pino from 'pino';
import { createCatalogApp } from '../../catalog-sim/src/app';
import { createApiApp } from '../../api/src/app';
import { openDatabase } from '../../api/src/database';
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
const serveWeb = process.env.SERVE_WEB === '1';
const publicPort = Number(process.env.PORT ?? 3000);
const webOutDir = path.resolve(process.cwd(), process.env.WEB_OUT_DIR ?? 'apps/web/out');

const logger = pino({ level: process.env.LOG_LEVEL ?? 'info', name: 'backend' });
const log = {
  info: (payload: Record<string, unknown>, message?: string) => logger.info(payload, message),
  error: (payload: Record<string, unknown>, message?: string) => logger.error(payload, message),
};

async function main(): Promise<void> {
  // DATABASE_URL enables a networked PostgreSQL (Render Postgres, Neon, ...), which
  // keeps the process small enough for 512 MB free instances. Without it the demo
  // falls back to embedded PGlite on local disk (zero setup locally).
  // PGlite's default initial WASM memory is 128 MB and can grow by copying, which
  // creates a large transient RSS peak. Hosts with small memory limits can set
  // PGLITE_INITIAL_MEMORY (bytes) to allocate the expected size up front.
  const initialMemory = Number(process.env.PGLITE_INITIAL_MEMORY ?? 0);
  const { db, info } = await openDatabase({
    dataDir,
    databaseUrl: process.env.DATABASE_URL,
    now: new Date(),
    initialMemory,
  });
  log.info(info, 'Database ready');

  const catalogApp = createCatalogApp();
  const apiApp = createApiApp({ db, logger: log });
  const bffApp = createBffApp({
    apiBaseUrl: process.env.API_BASE_URL ?? `http://${HOST}:${ports.api}`,
    catalogBaseUrl: process.env.CATALOG_BASE_URL ?? `http://${HOST}:${ports.catalog}`,
    featureScheduling,
    logger: log,
  });

  const servers: Server[] = [];
  servers.push(catalogApp.listen(ports.catalog, HOST));
  servers.push(apiApp.listen(ports.api, HOST));

  if (serveWeb) {
    const webApp = express();
    webApp.disable('x-powered-by');
    webApp.use('/backend', bffApp);
    webApp.use(express.static(webOutDir, { extensions: ['html'], maxAge: '1h' }));
    webApp.use((_req, res) => {
      res.status(404).sendFile(path.join(webOutDir, '404.html'));
    });
    servers.push(webApp.listen(publicPort, '0.0.0.0'));
    log.info(
      { publicPort, webOutDir, catalogPort: ports.catalog, apiPort: ports.api },
      'Public web + /backend listening (catalog & API on loopback)',
    );
  } else {
    servers.push(bffApp.listen(ports.bff, HOST));
    log.info(
      { catalogPort: ports.catalog, apiPort: ports.api, bffPort: ports.bff, featureScheduling },
      'Backend services listening on loopback (dev mode)',
    );
  }

  const shutdown = (signal: string) => {
    log.info({ signal }, 'Shutting down backend host');
    for (const server of servers) server.close();
    void db.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  log.error({ err: error }, 'Backend host failed to start');
  process.exit(1);
});
