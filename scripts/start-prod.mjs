#!/usr/bin/env node
/**
 * Single-entry launcher for managed Node hosts (Render, Railway, Fly, etc.).
 *
 * Public port: the web app (platform `PORT` or 3000).
 * Internal (loopback only): one backend process hosting catalog, domain API and BFF.
 * Keeping the backend in a single Node process plus the Next.js server fits a
 * 512 MB free instance. The browser only talks to the web origin, whose
 * `/backend/*` rewrite forwards to the BFF on 127.0.0.1.
 *
 * Use `npm run dev` for local development; run this after `npm run build`.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const backendEntry = path.join(root, 'apps', 'backend-host', 'dist', 'server.mjs');

const webPort = Number(process.env.PORT ?? 3000);
const ports = {
  catalog: Number(process.env.CATALOG_PORT ?? 4003),
  api: Number(process.env.API_PORT ?? 4001),
  bff: Number(process.env.BFF_PORT ?? 4002),
};

const childEnv = {
  ...process.env,
  NODE_ENV: process.env.NODE_ENV ?? 'production',
  CATALOG_PORT: String(ports.catalog),
  API_PORT: String(ports.api),
  BFF_PORT: String(ports.bff),
  API_BASE_URL: process.env.API_BASE_URL ?? `http://127.0.0.1:${ports.api}`,
  CATALOG_BASE_URL: process.env.CATALOG_BASE_URL ?? `http://127.0.0.1:${ports.catalog}`,
  // Baked into the Next.js build as the rewrite target; keep the default port.
  BFF_URL: process.env.BFF_URL ?? `http://127.0.0.1:${ports.bff}`,
  PGLITE_DATA_DIR: process.env.PGLITE_DATA_DIR ?? path.join(root, '.data', 'pg'),
};
// Only the web server should bind the platform-assigned public port.
delete childEnv.PORT;

const services = [
  {
    name: 'backend',
    cwd: root,
    command: process.execPath,
    args: [backendEntry],
  },
  {
    name: 'web',
    cwd: path.join(root, 'apps/web'),
    command: process.execPath,
    args: [nextBin, 'start', '-H', '0.0.0.0', '-p', String(webPort)],
  },
];

const children = [];
let shuttingDown = false;

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Process already gone.
      }
    }
  }
  setTimeout(() => process.exit(code), 1500).unref();
}

for (const service of services) {
  const child = spawn(service.command, service.args, {
    cwd: service.cwd,
    env: childEnv,
    stdio: 'inherit',
  });
  children.push(child);
  child.on('error', (error) => {
    console.error(`[start-prod] failed to start ${service.name}:`, error);
    shutdown(1);
  });
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(
      `[start-prod] ${service.name} exited unexpectedly (code=${code}, signal=${signal})`,
    );
    shutdown(1);
  });
}

console.log(
  `[start-prod] web :${webPort} (public) · backend process on loopback :${ports.bff}/:${ports.api}/:${ports.catalog}`,
);
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
