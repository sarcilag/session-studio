import path from 'node:path';
import dotenv from 'dotenv';
import pino from 'pino';
import { createCatalogApp } from './app';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env'), quiet: true });

const port = Number(process.env.CATALOG_PORT ?? 4003);
const logger = pino({ level: process.env.LOG_LEVEL ?? 'info', name: 'catalog' });

const app = createCatalogApp();

// Loopback only: internal service consumed by the BFF.
const server = app.listen(port, '127.0.0.1', () => {
  logger.info({ port }, 'Catalog service listening');
});

function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down catalog service');
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
