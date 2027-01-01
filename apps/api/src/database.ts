import { mkdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { Database } from './db';
import { migrate, pgliteDatabase } from './db';
import { postgresDatabase } from './pgDatabase';
import { seedDemoData } from './seed';

export interface OpenDatabaseOptions {
  /** Directory for the embedded PGlite database when DATABASE_URL is not set. */
  dataDir: string;
  /** Networked PostgreSQL connection string. When set, embedded PGlite is skipped. */
  databaseUrl?: string;
  now?: Date;
  /** PGlite initial WASM memory in bytes (optional). */
  initialMemory?: number;
}

export interface OpenedDatabase {
  db: Database;
  info: Record<string, unknown>;
}

/**
 * Opens PostgreSQL from DATABASE_URL when present (managed hosts), otherwise
 * falls back to embedded PGlite on local disk (zero-setup local demo).
 */
export async function openDatabase(options: OpenDatabaseOptions): Promise<OpenedDatabase> {
  const now = options.now ?? new Date();
  const databaseUrl = options.databaseUrl?.trim();

  if (databaseUrl) {
    const db = postgresDatabase(databaseUrl);
    try {
      await migrate(db);
      const seeded = await seedDemoData(db, now);
      return { db, info: { database: 'postgres', seeded } };
    } catch (error) {
      await db.close().catch(() => undefined);
      throw error;
    }
  }

  await mkdir(options.dataDir, { recursive: true });
  const initialMemory = options.initialMemory ?? 0;
  const pg = new PGlite(options.dataDir, initialMemory > 0 ? { initialMemory } : undefined);
  const db = pgliteDatabase(pg);
  await migrate(db);
  const seeded = await seedDemoData(db, now);
  return { db, info: { database: 'pglite', dataDir: options.dataDir, seeded } };
}
