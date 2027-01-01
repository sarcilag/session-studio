import type { PGlite } from '@electric-sql/pglite';
import {
  CAMPAIGN_STATUSES,
  PROBLEM_TYPES,
  type Campaign,
  type CampaignEvent,
  type CampaignEventType,
  type CampaignStatus,
  type CampaignSummary,
  type CategoryId,
  type DiscountType,
} from '@mcp/shared';
import type { Db } from './db';
import { problem } from './errors';

const CAMPAIGN_COLUMNS =
  'id, merchant_id, title, description, category, discount_type, discount_value, starts_at, ends_at, status, created_at, updated_at, ended_at';
const EVENT_COLUMNS = 'id, campaign_id, type, from_status, to_status, actor, note, created_at';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface CampaignRow {
  id: string;
  merchant_id: string;
  title: string;
  description: string | null;
  category: CategoryId;
  discount_type: DiscountType;
  discount_value: number;
  starts_at: Date | string;
  ends_at: Date | string;
  status: CampaignStatus;
  created_at: Date | string;
  updated_at: Date | string;
  ended_at: Date | string | null;
}

interface EventRow {
  id: string;
  campaign_id: string;
  type: CampaignEventType;
  from_status: CampaignStatus | null;
  to_status: CampaignStatus | null;
  actor: string;
  note: string | null;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toCampaign(row: CampaignRow): Campaign {
  return {
    id: row.id,
    merchantId: row.merchant_id,
    title: row.title,
    description: row.description,
    category: row.category,
    discountType: row.discount_type,
    discountValue: Number(row.discount_value),
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    status: row.status,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    endedAt: row.ended_at ? iso(row.ended_at) : null,
  };
}

function toEvent(row: EventRow): CampaignEvent {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    type: row.type,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    actor: row.actor,
    note: row.note,
    createdAt: iso(row.created_at),
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export interface CampaignDraftFields {
  title: string;
  description: string | null;
  category: CategoryId;
  discountType: DiscountType;
  discountValue: number;
  startsAt: string;
  endsAt: string;
}

export interface InsertCampaignInput extends CampaignDraftFields {
  merchantId: string;
  createdAt: string;
}

export interface ListCampaignsFilters {
  status?: CampaignStatus;
  category?: CategoryId;
  q?: string;
  cursor?: string;
  limit: number;
}

export interface CampaignListResult {
  items: Campaign[];
  nextCursor: string | null;
}

export interface InsertEventInput {
  campaignId: string;
  type: CampaignEventType;
  fromStatus: CampaignStatus | null;
  toStatus: CampaignStatus | null;
  actor: string;
  note: string | null;
  createdAt: string;
}

export interface StatusPatch {
  status: CampaignStatus;
  endedAt?: string | null;
  updatedAt: string;
}

export interface IdempotencyRecord {
  requestHash: string;
  responseJson: unknown;
}

export class CampaignRepository {
  constructor(private readonly pg: PGlite) {}

  /** Adapter so the PGlite connection can be used wherever a Db is expected. */
  db(): Db {
    return this.pg as unknown as Db;
  }

  async transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
    return this.pg.transaction(async (tx) => work(tx as unknown as Db));
  }

  async findById(q: Db, id: string): Promise<Campaign | null> {
    if (!UUID_RE.test(id)) return null;
    const result = await q.query<CampaignRow>(
      `SELECT ${CAMPAIGN_COLUMNS} FROM campaigns WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? toCampaign(row) : null;
  }

  async findOverlapping(
    q: Db,
    merchantId: string,
    category: CategoryId,
    startsAt: string,
    endsAt: string,
    excludeId?: string,
  ): Promise<Campaign | null> {
    const params: unknown[] = [merchantId, category, startsAt, endsAt];
    let excludeSql = '';
    if (excludeId) {
      params.push(excludeId);
      excludeSql = ` AND id <> $${params.length}`;
    }
    const result = await q.query<CampaignRow>(
      `SELECT ${CAMPAIGN_COLUMNS} FROM campaigns
       WHERE merchant_id = $1 AND category = $2
         AND status IN ('scheduled', 'active')
         AND starts_at < $4 AND ends_at > $3${excludeSql}
       ORDER BY starts_at ASC
       LIMIT 1`,
      params,
    );
    const row = result.rows[0];
    return row ? toCampaign(row) : null;
  }

  async insertCampaign(q: Db, input: InsertCampaignInput): Promise<Campaign> {
    const result = await q.query<CampaignRow>(
      `INSERT INTO campaigns
         (merchant_id, title, description, category, discount_type, discount_value,
          starts_at, ends_at, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9, $9)
       RETURNING ${CAMPAIGN_COLUMNS}`,
      [
        input.merchantId,
        input.title,
        input.description,
        input.category,
        input.discountType,
        input.discountValue,
        input.startsAt,
        input.endsAt,
        input.createdAt,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Insert campaign returned no row');
    return toCampaign(row);
  }

  async updateDraft(
    q: Db,
    id: string,
    fields: CampaignDraftFields,
    updatedAt: string,
  ): Promise<Campaign | null> {
    const result = await q.query<CampaignRow>(
      `UPDATE campaigns
       SET title = $2, description = $3, category = $4, discount_type = $5,
           discount_value = $6, starts_at = $7, ends_at = $8, updated_at = $9
       WHERE id = $1 AND status = 'draft'
       RETURNING ${CAMPAIGN_COLUMNS}`,
      [
        id,
        fields.title,
        fields.description,
        fields.category,
        fields.discountType,
        fields.discountValue,
        fields.startsAt,
        fields.endsAt,
        updatedAt,
      ],
    );
    const row = result.rows[0];
    return row ? toCampaign(row) : null;
  }

  /** Optimistic status change: only applies when the current status matches expectedStatus. */
  async updateStatus(
    q: Db,
    id: string,
    expectedStatus: CampaignStatus,
    patch: StatusPatch,
  ): Promise<Campaign | null> {
    const result = await q.query<CampaignRow>(
      `UPDATE campaigns
       SET status = $3, updated_at = $4, ended_at = COALESCE($5::timestamptz, ended_at)
       WHERE id = $1 AND status = $2
       RETURNING ${CAMPAIGN_COLUMNS}`,
      [id, expectedStatus, patch.status, patch.updatedAt, patch.endedAt ?? null],
    );
    const row = result.rows[0];
    return row ? toCampaign(row) : null;
  }

  async insertEvent(q: Db, input: InsertEventInput): Promise<CampaignEvent> {
    const result = await q.query<EventRow>(
      `INSERT INTO campaign_events (campaign_id, type, from_status, to_status, actor, note, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${EVENT_COLUMNS}`,
      [
        input.campaignId,
        input.type,
        input.fromStatus,
        input.toStatus,
        input.actor,
        input.note,
        input.createdAt,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Insert event returned no row');
    return toEvent(row);
  }

  async listEvents(q: Db, campaignId: string): Promise<CampaignEvent[]> {
    const result = await q.query<EventRow>(
      `SELECT ${EVENT_COLUMNS} FROM campaign_events WHERE campaign_id = $1 ORDER BY seq ASC`,
      [campaignId],
    );
    return result.rows.map(toEvent);
  }

  async list(
    merchantId: string,
    filters: ListCampaignsFilters,
    q?: Db,
  ): Promise<CampaignListResult> {
    const db = q ?? this.db();
    const params: unknown[] = [merchantId];
    let where = 'merchant_id = $1';

    if (filters.status) {
      params.push(filters.status);
      where += ` AND status = $${params.length}`;
    }
    if (filters.category) {
      params.push(filters.category);
      where += ` AND category = $${params.length}`;
    }
    if (filters.q) {
      params.push(`%${escapeLike(filters.q)}%`);
      const placeholder = `$${params.length}`;
      where += ` AND (title ILIKE ${placeholder} OR COALESCE(description, '') ILIKE ${placeholder})`;
    }
    if (filters.cursor) {
      const cursor = decodeCursor(filters.cursor);
      params.push(cursor.createdAt);
      const createdAtPlaceholder = `$${params.length}`;
      params.push(cursor.id);
      const idPlaceholder = `$${params.length}`;
      where += ` AND (created_at < ${createdAtPlaceholder} OR (created_at = ${createdAtPlaceholder} AND id < ${idPlaceholder}))`;
    }

    params.push(filters.limit + 1);
    const limitPlaceholder = `$${params.length}`;
    const result = await db.query<CampaignRow>(
      `SELECT ${CAMPAIGN_COLUMNS} FROM campaigns
       WHERE ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT ${limitPlaceholder}`,
      params,
    );

    const hasMore = result.rows.length > filters.limit;
    const rows = hasMore ? result.rows.slice(0, filters.limit) : result.rows;
    const items = rows.map(toCampaign);
    const last = items[items.length - 1];
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  async summary(merchantId: string, q?: Db): Promise<CampaignSummary> {
    const db = q ?? this.db();
    const result = await db.query<{ status: CampaignStatus; count: number }>(
      `SELECT status, COUNT(*)::int AS count FROM campaigns WHERE merchant_id = $1 GROUP BY status`,
      [merchantId],
    );
    const byStatus = Object.fromEntries(CAMPAIGN_STATUSES.map((status) => [status, 0])) as Record<
      CampaignStatus,
      number
    >;
    let total = 0;
    for (const row of result.rows) {
      byStatus[row.status] = Number(row.count);
      total += Number(row.count);
    }
    return { total, byStatus };
  }

  /**
   * Time-based reconciliation, run before reads and transitions:
   * - scheduled/active campaigns past their end date become ended;
   * - scheduled campaigns whose start date was reached become active.
   * Returns the number of campaigns that changed state.
   */
  async reconcile(q: Db, nowIso: string): Promise<number> {
    let changed = 0;

    const ending = await q.query<CampaignRow>(
      `SELECT ${CAMPAIGN_COLUMNS} FROM campaigns
       WHERE status IN ('scheduled', 'active') AND ends_at <= $1`,
      [nowIso],
    );
    for (const row of ending.rows) {
      const updated = await this.updateStatus(q, row.id, row.status, {
        status: 'ended',
        endedAt: iso(row.ends_at),
        updatedAt: nowIso,
      });
      if (!updated) continue;
      changed += 1;
      await this.insertEvent(q, {
        campaignId: row.id,
        type: 'ended',
        fromStatus: row.status,
        toStatus: 'ended',
        actor: 'system',
        note: 'Window ended automatically',
        createdAt: nowIso,
      });
    }

    const starting = await q.query<CampaignRow>(
      `SELECT ${CAMPAIGN_COLUMNS} FROM campaigns
       WHERE status = 'scheduled' AND starts_at <= $1 AND ends_at > $1`,
      [nowIso],
    );
    for (const row of starting.rows) {
      const updated = await this.updateStatus(q, row.id, 'scheduled', {
        status: 'active',
        updatedAt: nowIso,
      });
      if (!updated) continue;
      changed += 1;
      await this.insertEvent(q, {
        campaignId: row.id,
        type: 'activated',
        fromStatus: 'scheduled',
        toStatus: 'active',
        actor: 'system',
        note: 'Scheduled start reached',
        createdAt: nowIso,
      });
    }

    return changed;
  }

  async getIdempotency(q: Db, merchantId: string, key: string): Promise<IdempotencyRecord | null> {
    const result = await q.query<{ request_hash: string; response_json: unknown }>(
      `SELECT request_hash, response_json FROM idempotency_keys WHERE merchant_id = $1 AND key = $2`,
      [merchantId, key],
    );
    const row = result.rows[0];
    if (!row) return null;
    return { requestHash: row.request_hash, responseJson: row.response_json };
  }

  async saveIdempotency(
    q: Db,
    merchantId: string,
    key: string,
    requestHash: string,
    responseJson: unknown,
    createdAt: string,
  ): Promise<void> {
    await q.query(
      `INSERT INTO idempotency_keys (merchant_id, key, request_hash, response_json, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (merchant_id, key) DO NOTHING`,
      [merchantId, key, requestHash, JSON.stringify(responseJson), createdAt],
    );
  }
}

export function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { createdAt: string; id: string } {
  let decoded = '';
  try {
    decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  } catch {
    decoded = '';
  }
  const separator = decoded.indexOf('|');
  if (separator === -1) {
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Invalid pagination cursor',
      'The pagination cursor is invalid. Request the first page again without a cursor.',
    );
  }
  const createdAt = decoded.slice(0, separator);
  const id = decoded.slice(separator + 1);
  if (Number.isNaN(Date.parse(createdAt)) || !UUID_RE.test(id)) {
    throw problem(
      400,
      PROBLEM_TYPES.badRequest,
      'Invalid pagination cursor',
      'The pagination cursor is invalid. Request the first page again without a cursor.',
    );
  }
  return { createdAt, id };
}
