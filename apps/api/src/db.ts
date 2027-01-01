import type { PGlite } from '@electric-sql/pglite';

/** Minimal query surface shared by PGlite and its transaction handle. */
export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id text NOT NULL,
  title text NOT NULL,
  description text,
  category text NOT NULL,
  discount_type text NOT NULL,
  discount_value integer NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CONSTRAINT campaigns_status_check CHECK (status IN ('draft','scheduled','active','ended','cancelled')),
  CONSTRAINT campaigns_discount_type_check CHECK (discount_type IN ('percentage','fixed')),
  CONSTRAINT campaigns_window_check CHECK (ends_at > starts_at),
  CONSTRAINT campaigns_discount_value_check CHECK (discount_value > 0)
);

CREATE INDEX IF NOT EXISTS campaigns_merchant_created_idx
  ON campaigns (merchant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS campaigns_merchant_status_idx
  ON campaigns (merchant_id, status);
CREATE INDEX IF NOT EXISTS campaigns_overlap_idx
  ON campaigns (merchant_id, category, status, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS campaign_events (
  seq bigserial PRIMARY KEY,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  type text NOT NULL,
  from_status text,
  to_status text,
  actor text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS campaign_events_campaign_idx
  ON campaign_events (campaign_id, seq);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  merchant_id text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, key)
);
`;

export async function migrate(db: PGlite): Promise<void> {
  await db.exec(SCHEMA_SQL);
}
