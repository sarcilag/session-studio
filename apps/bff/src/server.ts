import path from 'node:path';
import dotenv from 'dotenv';
import pino from 'pino';
import { createBffApp } from './app';
import { loadConfig } from './config';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env'), quiet: true });

const config = loadConfig();
const baseLogger = pino({ level: config.logLevel, name: 'bff' });
const logger = {
  info: (payload: Record<string, unknown>, message?: string) => baseLogger.info(payload, message),
  error: (payload: Record<string, unknown>, message?: string) => baseLogger.error(payload, message),
};

const app = createBffApp({
  apiBaseUrl: config.apiBaseUrl,
  catalogBaseUrl: config.catalogBaseUrl,
  featureScheduling: config.featureScheduling,
  logger,
});

const server = app.listen(config.port, () => {
  logger.info(
    {
      port: config.port,
      apiBaseUrl: config.apiBaseUrl,
      catalogBaseUrl: config.catalogBaseUrl,
      featureScheduling: config.featureScheduling,
    },
    'BFF listening',
  );
});

function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down BFF');
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
