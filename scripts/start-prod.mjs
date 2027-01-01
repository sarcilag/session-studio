#!/usr/bin/env node
/**
 * Production entry point for managed Node hosts (Render, Railway, Fly, etc.).
 *
 * ONE Node process serves everything:
 * - `apps/web/out` (Next.js static export) on the public `PORT` (0.0.0.0)
 * - the BFF mounted at `/backend` on the same public port
 * - catalog + domain API on loopback ports 4003 / 4001
 * - PostgreSQL from DATABASE_URL when set, else embedded PGlite on local disk
 *
 * Run `npm run build` first. Locally: `npm run dev` is the development setup.
 * This file only sets environment defaults and imports the bundled backend host
 * in-process (no child process, keeping the memory footprint minimal).
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'apps', 'backend-host', 'dist', 'server.mjs');

const ports = {
  catalog: Number(process.env.CATALOG_PORT ?? 4003),
  api: Number(process.env.API_PORT ?? 4001),
  bff: Number(process.env.BFF_PORT ?? 4002),
};

Object.assign(process.env, {
  NODE_ENV: process.env.NODE_ENV ?? 'production',
  SERVE_WEB: '1',
  PORT: String(process.env.PORT ?? 3000),
  CATALOG_PORT: String(ports.catalog),
  API_PORT: String(ports.api),
  BFF_PORT: String(ports.bff),
  API_BASE_URL: process.env.API_BASE_URL ?? `http://127.0.0.1:${ports.api}`,
  CATALOG_BASE_URL: process.env.CATALOG_BASE_URL ?? `http://127.0.0.1:${ports.catalog}`,
  PGLITE_DATA_DIR: process.env.PGLITE_DATA_DIR ?? path.join(root, '.data', 'pg'),
  WEB_OUT_DIR: process.env.WEB_OUT_DIR ?? path.join(root, 'apps', 'web', 'out'),
});

await import(pathToFileURL(entry).href);
