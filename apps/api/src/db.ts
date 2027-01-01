import type { PGlite } from '@electric-sql/pglite';

/** Minimal query surface shared by PGlite, node-postgres and their transaction handles. */
export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/** A database connection that can run DDL, transactions and clean up after itself. */
export interface Database extends Db {
  exec(sql: string): Promise<void>;
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  title text NOT NULL,
  description text,
  track text NOT NULL,
  capacity integer NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CONSTRAINT sessions_status_check CHECK (status IN ('draft','scheduled','active','ended','cancelled')),
  CONSTRAINT sessions_window_check CHECK (ends_at > starts_at),
  CONSTRAINT sessions_capacity_check CHECK (capacity > 0)
);

CREATE INDEX IF NOT EXISTS sessions_workspace_created_idx
  ON sessions (workspace_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS sessions_workspace_status_idx
  ON sessions (workspace_id, status);
CREATE INDEX IF NOT EXISTS sessions_overlap_idx
  ON sessions (workspace_id, track, status, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS session_events (
  seq bigserial PRIMARY KEY,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  type text NOT NULL,
  from_status text,
  to_status text,
  actor text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS session_events_session_idx
  ON session_events (session_id, seq);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  workspace_id text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, key)
);
`;

export async function migrate(db: Database): Promise<void> {
  await db.exec(SCHEMA_SQL);
}

/** Wraps an embedded PGlite instance behind the shared Database interface. */
export function pgliteDatabase(pg: PGlite): Database {
  return {
    async query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> {
      const result = await pg.query<T>(sql, params as never[]);
      return { rows: result.rows };
    },
    async exec(sql: string): Promise<void> {
      await pg.exec(sql);
    },
    async transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
      return pg.transaction(async (tx) =>
        work({
          async query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }> {
            const result = await tx.query<R>(sql, params as never[]);
            return { rows: result.rows };
          },
        }),
      );
    },
    async close(): Promise<void> {
      await pg.close();
    },
  };
}
