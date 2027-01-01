import type { PGlite } from '@electric-sql/pglite';
import {
  PROBLEM_TYPES,
  SESSION_STATUSES,
  type Session,
  type SessionEvent,
  type SessionEventType,
  type SessionStatus,
  type SessionSummary,
  type TrackId,
} from '@mcp/shared';
import type { Db } from './db';
import { problem } from './errors';

const SESSION_COLUMNS =
  'id, workspace_id, title, description, track, capacity, starts_at, ends_at, status, created_at, updated_at, ended_at';
const EVENT_COLUMNS = 'id, session_id, type, from_status, to_status, actor, note, created_at';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SessionRow {
  id: string;
  workspace_id: string;
  title: string;
  description: string | null;
  track: TrackId;
  capacity: number;
  starts_at: Date | string;
  ends_at: Date | string;
  status: SessionStatus;
  created_at: Date | string;
  updated_at: Date | string;
  ended_at: Date | string | null;
}

interface EventRow {
  id: string;
  session_id: string;
  type: SessionEventType;
  from_status: SessionStatus | null;
  to_status: SessionStatus | null;
  actor: string;
  note: string | null;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toSession(row: SessionRow): Session {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    description: row.description,
    track: row.track,
    capacity: Number(row.capacity),
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    status: row.status,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    endedAt: row.ended_at ? iso(row.ended_at) : null,
  };
}

function toEvent(row: EventRow): SessionEvent {
  return {
    id: row.id,
    sessionId: row.session_id,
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

export interface SessionDraftFields {
  title: string;
  description: string | null;
  track: TrackId;
  capacity: number;
  startsAt: string;
  endsAt: string;
}

export interface InsertSessionInput extends SessionDraftFields {
  workspaceId: string;
  createdAt: string;
}

export interface ListSessionsFilters {
  status?: SessionStatus;
  track?: TrackId;
  q?: string;
  cursor?: string;
  limit: number;
}

export interface SessionListResult {
  items: Session[];
  nextCursor: string | null;
}

export interface InsertEventInput {
  sessionId: string;
  type: SessionEventType;
  fromStatus: SessionStatus | null;
  toStatus: SessionStatus | null;
  actor: string;
  note: string | null;
  createdAt: string;
}

export interface StatusPatch {
  status: SessionStatus;
  endedAt?: string | null;
  updatedAt: string;
}

export interface IdempotencyRecord {
  requestHash: string;
  responseJson: unknown;
}

export class SessionRepository {
  constructor(private readonly pg: PGlite) {}

  /** Adapter so the PGlite connection can be used wherever a Db is expected. */
  db(): Db {
    return this.pg as unknown as Db;
  }

  async transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
    return this.pg.transaction(async (tx) => work(tx as unknown as Db));
  }

  async findById(q: Db, id: string): Promise<Session | null> {
    if (!UUID_RE.test(id)) return null;
    const result = await q.query<SessionRow>(
      `SELECT ${SESSION_COLUMNS} FROM sessions WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? toSession(row) : null;
  }

  async findOverlapping(
    q: Db,
    workspaceId: string,
    track: TrackId,
    startsAt: string,
    endsAt: string,
    excludeId?: string,
  ): Promise<Session | null> {
    const params: unknown[] = [workspaceId, track, startsAt, endsAt];
    let excludeSql = '';
    if (excludeId) {
      params.push(excludeId);
      excludeSql = ` AND id <> $${params.length}`;
    }
    const result = await q.query<SessionRow>(
      `SELECT ${SESSION_COLUMNS} FROM sessions
       WHERE workspace_id = $1 AND track = $2
         AND status IN ('scheduled', 'active')
         AND starts_at < $4 AND ends_at > $3${excludeSql}
       ORDER BY starts_at ASC
       LIMIT 1`,
      params,
    );
    const row = result.rows[0];
    return row ? toSession(row) : null;
  }

  async insertSession(q: Db, input: InsertSessionInput): Promise<Session> {
    const result = await q.query<SessionRow>(
      `INSERT INTO sessions
         (workspace_id, title, description, track, capacity,
          starts_at, ends_at, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8, $8)
       RETURNING ${SESSION_COLUMNS}`,
      [
        input.workspaceId,
        input.title,
        input.description,
        input.track,
        input.capacity,
        input.startsAt,
        input.endsAt,
        input.createdAt,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Insert session returned no row');
    return toSession(row);
  }

  async updateDraft(
    q: Db,
    id: string,
    fields: SessionDraftFields,
    updatedAt: string,
  ): Promise<Session | null> {
    const result = await q.query<SessionRow>(
      `UPDATE sessions
       SET title = $2, description = $3, track = $4, capacity = $5,
           starts_at = $6, ends_at = $7, updated_at = $8
       WHERE id = $1 AND status = 'draft'
       RETURNING ${SESSION_COLUMNS}`,
      [
        id,
        fields.title,
        fields.description,
        fields.track,
        fields.capacity,
        fields.startsAt,
        fields.endsAt,
        updatedAt,
      ],
    );
    const row = result.rows[0];
    return row ? toSession(row) : null;
  }

  /** Optimistic status change: only applies when the current status matches expectedStatus. */
  async updateStatus(
    q: Db,
    id: string,
    expectedStatus: SessionStatus,
    patch: StatusPatch,
  ): Promise<Session | null> {
    const result = await q.query<SessionRow>(
      `UPDATE sessions
       SET status = $3, updated_at = $4, ended_at = COALESCE($5::timestamptz, ended_at)
       WHERE id = $1 AND status = $2
       RETURNING ${SESSION_COLUMNS}`,
      [id, expectedStatus, patch.status, patch.updatedAt, patch.endedAt ?? null],
    );
    const row = result.rows[0];
    return row ? toSession(row) : null;
  }

  async insertEvent(q: Db, input: InsertEventInput): Promise<SessionEvent> {
    const result = await q.query<EventRow>(
      `INSERT INTO session_events (session_id, type, from_status, to_status, actor, note, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${EVENT_COLUMNS}`,
      [
        input.sessionId,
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

  async listEvents(q: Db, sessionId: string): Promise<SessionEvent[]> {
    const result = await q.query<EventRow>(
      `SELECT ${EVENT_COLUMNS} FROM session_events WHERE session_id = $1 ORDER BY seq ASC`,
      [sessionId],
    );
    return result.rows.map(toEvent);
  }

  async list(
    workspaceId: string,
    filters: ListSessionsFilters,
    q?: Db,
  ): Promise<SessionListResult> {
    const db = q ?? this.db();
    const params: unknown[] = [workspaceId];
    let where = 'workspace_id = $1';

    if (filters.status) {
      params.push(filters.status);
      where += ` AND status = $${params.length}`;
    }
    if (filters.track) {
      params.push(filters.track);
      where += ` AND track = $${params.length}`;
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
    const result = await db.query<SessionRow>(
      `SELECT ${SESSION_COLUMNS} FROM sessions
       WHERE ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT ${limitPlaceholder}`,
      params,
    );

    const hasMore = result.rows.length > filters.limit;
    const rows = hasMore ? result.rows.slice(0, filters.limit) : result.rows;
    const items = rows.map(toSession);
    const last = items[items.length - 1];
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  async summary(workspaceId: string, q?: Db): Promise<SessionSummary> {
    const db = q ?? this.db();
    const result = await db.query<{ status: SessionStatus; count: number }>(
      `SELECT status, COUNT(*)::int AS count FROM sessions WHERE workspace_id = $1 GROUP BY status`,
      [workspaceId],
    );
    const byStatus = Object.fromEntries(SESSION_STATUSES.map((status) => [status, 0])) as Record<
      SessionStatus,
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
   * - scheduled/active sessions past their end date become ended;
   * - scheduled sessions whose start date was reached become active.
   * Returns the number of sessions that changed state.
   */
  async reconcile(q: Db, nowIso: string): Promise<number> {
    let changed = 0;

    const ending = await q.query<SessionRow>(
      `SELECT ${SESSION_COLUMNS} FROM sessions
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
        sessionId: row.id,
        type: 'ended',
        fromStatus: row.status,
        toStatus: 'ended',
        actor: 'system',
        note: 'Window ended automatically',
        createdAt: nowIso,
      });
    }

    const starting = await q.query<SessionRow>(
      `SELECT ${SESSION_COLUMNS} FROM sessions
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
        sessionId: row.id,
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

  async getIdempotency(q: Db, workspaceId: string, key: string): Promise<IdempotencyRecord | null> {
    const result = await q.query<{ request_hash: string; response_json: unknown }>(
      `SELECT request_hash, response_json FROM idempotency_keys WHERE workspace_id = $1 AND key = $2`,
      [workspaceId, key],
    );
    const row = result.rows[0];
    if (!row) return null;
    return { requestHash: row.request_hash, responseJson: row.response_json };
  }

  async saveIdempotency(
    q: Db,
    workspaceId: string,
    key: string,
    requestHash: string,
    responseJson: unknown,
    createdAt: string,
  ): Promise<void> {
    await q.query(
      `INSERT INTO idempotency_keys (workspace_id, key, request_hash, response_json, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (workspace_id, key) DO NOTHING`,
      [workspaceId, key, requestHash, JSON.stringify(responseJson), createdAt],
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
