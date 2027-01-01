import { PGlite } from '@electric-sql/pglite';
import type { Express } from 'express';
import { createApiApp } from '../src/app';
import type { Database } from '../src/db';
import { migrate, pgliteDatabase } from '../src/db';
import { seedDemoData } from '../src/seed';

export const TEST_NOW = new Date('2027-03-10T12:00:00.000Z');
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

const silentLogger = { info: () => undefined, error: () => undefined };

export interface TestApi {
  db: Database;
  app: Express;
  now(): Date;
  advance(ms: number): void;
  setNow(date: Date): void;
  close(): Promise<void>;
}

export async function setupTestApi(options: { seed?: boolean; now?: Date } = {}): Promise<TestApi> {
  const db = pgliteDatabase(new PGlite());
  await migrate(db);
  let current = new Date(options.now ?? TEST_NOW.getTime());
  const now = () => new Date(current.getTime());
  if (options.seed ?? true) {
    await seedDemoData(db, current);
  }
  const app = createApiApp({ db, now, logger: silentLogger });
  return {
    db,
    app,
    now,
    advance(ms: number) {
      current = new Date(current.getTime() + ms);
    },
    setNow(date: Date) {
      current = new Date(date.getTime());
    },
    async close() {
      await db.close();
    },
  };
}

export function iso(offsetMsFromNow: number, base: Date = TEST_NOW): string {
  return new Date(base.getTime() + offsetMsFromNow).toISOString();
}
