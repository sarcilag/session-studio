import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import dotenv from 'dotenv';
import pino from 'pino';
import { createApiApp } from './app';
import { migrate } from './db';
import { seedDemoData } from './seed';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env'), quiet: true });

const port = Number(process.env.API_PORT ?? 4001);
const baseLogger = pino({ level: process.env.LOG_LEVEL ?? 'info', name: 'api' });
const logger = {
  info: (payload: Record<string, unknown>, message?: string) => baseLogger.info(payload, message),
  error: (payload: Record<string, unknown>, message?: string) => baseLogger.error(payload, message),
};
const dataDir = path.resolve(process.cwd(), process.env.PGLITE_DATA_DIR ?? '../../.data/pg');

async function main(): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  const db = new PGlite(dataDir);
  await migrate(db);
  const seeded = await seedDemoData(db, new Date());
  logger.info({ dataDir, seeded }, 'Database ready');

  const app = createApiApp({ db, logger });
  // Loopback only: this service is internal; only the web app is public (PORT).
  const server = app.listen(port, '127.0.0.1', () => {
    logger.info({ port }, 'Domain API listening');
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down domain API');
    server.close(() => {
      void db.close().finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  logger.error({ err: error }, 'Domain API failed to start');
  process.exit(1);
});
