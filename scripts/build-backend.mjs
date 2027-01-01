#!/usr/bin/env node
/**
 * Bundles the backend host (catalog + domain API + BFF + shared contracts)
 * into a single ESM file so production only needs plain `node` (no tsx).
 * Third-party packages stay external and are resolved from node_modules.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

await build({
  entryPoints: [path.join(root, 'apps/backend-host/src/server.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: path.join(root, 'apps/backend-host/dist/server.mjs'),
  external: ['@electric-sql/pglite', 'pg', 'pino', 'express', 'helmet', 'dotenv', 'zod'],
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  logLevel: 'info',
});
