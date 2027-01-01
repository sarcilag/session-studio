import pg from 'pg';
import type { Database, Db } from './db';

/**
 * Networked PostgreSQL (Render Postgres, Neon, Supabase, any standard server)
 * behind the same Database interface as embedded PGlite.
 */
export function postgresDatabase(
  connectionString: string,
  options: { max?: number } = {},
): Database {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 5 });
  return {
    async query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> {
      const result = await pool.query(sql, params as never[]);
      return { rows: result.rows as T[] };
    },
    async exec(sql: string): Promise<void> {
      await pool.query(sql);
    },
    async transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx: Db = {
          async query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }> {
            const result = await client.query(sql, params as never[]);
            return { rows: result.rows as R[] };
          },
        };
        const result = await work(tx);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Connection already gone; surface the original error instead.
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}
