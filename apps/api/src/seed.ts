import type { PGlite } from '@electric-sql/pglite';
import type { SessionStatus, TrackId } from '@mcp/shared';
import type { Db } from './db';
import { SessionRepository } from './repository';

interface SeedSpec {
  workspaceId: string;
  actor: string;
  title: string;
  description: string;
  track: TrackId;
  capacity: number;
  /** Dates and lifecycle timestamps are offsets in hours relative to "now". */
  startsAtH: number;
  endsAtH: number;
  createdH: number;
  status: SessionStatus;
  publishedH?: number;
  scheduledH?: number;
  cancelledH?: number;
}

const SEED_SPECS: SeedSpec[] = [
  // ── Northstar Academy (operator: Maya Chen) ──────────────────────────────
  {
    workspaceId: 'northstar',
    actor: 'Maya Chen',
    title: 'Hands-on Analytics with SQL',
    description: 'A practical workshop on window functions, CTEs and query tuning for analysts.',
    track: 'data',
    capacity: 40,
    startsAtH: -48,
    endsAtH: 288,
    createdH: -216,
    publishedH: -48,
    status: 'active',
  },
  {
    workspaceId: 'northstar',
    actor: 'Maya Chen',
    title: 'Product Discovery Sprint',
    description:
      'A two-day sprint to map assumptions, interviews and opportunity areas for a new feature.',
    track: 'product',
    capacity: 30,
    startsAtH: 72,
    endsAtH: 240,
    createdH: -24,
    scheduledH: -20,
    status: 'scheduled',
  },
  {
    workspaceId: 'northstar',
    actor: 'Maya Chen',
    title: 'Prompt Engineering for Analysts',
    description:
      'Early draft: practical prompting patterns and guardrails for reporting workflows.',
    track: 'data',
    capacity: 24,
    startsAtH: 336,
    endsAtH: 504,
    createdH: -4,
    status: 'draft',
  },
  {
    workspaceId: 'northstar',
    actor: 'Maya Chen',
    title: 'Dashboard Design Intensive',
    description:
      'From raw metrics to a clear management dashboard: layout, chart choice and accessibility.',
    track: 'data',
    capacity: 20,
    startsAtH: -960,
    endsAtH: -240,
    createdH: -1320,
    publishedH: -958,
    status: 'ended',
  },
  {
    workspaceId: 'northstar',
    actor: 'Maya Chen',
    title: 'SQL Office Hours (pilot)',
    description: 'Internal pilot session — never published.',
    track: 'product',
    capacity: 15,
    startsAtH: 144,
    endsAtH: 192,
    createdH: -144,
    cancelledH: -120,
    status: 'cancelled',
  },
  // ── Harbor Design Lab (operator: Diego Ríos) ─────────────────────────────
  {
    workspaceId: 'harbor',
    actor: 'Diego Ríos',
    title: 'Design Systems Bootcamp',
    description:
      'Build a token-driven component library and learn how to document it for product teams.',
    track: 'design',
    capacity: 35,
    startsAtH: -24,
    endsAtH: 336,
    createdH: -120,
    publishedH: -23,
    status: 'active',
  },
  {
    workspaceId: 'harbor',
    actor: 'Diego Ríos',
    title: 'Feedback that Lands',
    description:
      'Practice giving specific, kind and actionable feedback in a hands-on leadership lab.',
    track: 'leadership',
    capacity: 25,
    startsAtH: 120,
    endsAtH: 192,
    createdH: -48,
    scheduledH: -40,
    status: 'scheduled',
  },
  {
    workspaceId: 'harbor',
    actor: 'Diego Ríos',
    title: 'Portfolio Reviews: Product Design',
    description: 'Small-group portfolio critique for designers preparing for product interviews.',
    track: 'design',
    capacity: 12,
    startsAtH: 480,
    endsAtH: 648,
    createdH: -3,
    status: 'draft',
  },
  {
    workspaceId: 'harbor',
    actor: 'Diego Ríos',
    title: 'Facilitation Foundations',
    description: 'Workshop on running inclusive, high-energy sessions for remote teams.',
    track: 'design',
    capacity: 30,
    startsAtH: -1440,
    endsAtH: -720,
    createdH: -1680,
    publishedH: -1438,
    status: 'ended',
  },
];

function offset(now: Date, hours: number): string {
  return new Date(now.getTime() + hours * 3_600_000).toISOString();
}

async function seedOne(repo: SessionRepository, tx: Db, spec: SeedSpec, now: Date): Promise<void> {
  const createdAt = offset(now, spec.createdH);
  let current = await repo.insertSession(tx, {
    workspaceId: spec.workspaceId,
    title: spec.title,
    description: spec.description,
    track: spec.track,
    capacity: spec.capacity,
    startsAt: offset(now, spec.startsAtH),
    endsAt: offset(now, spec.endsAtH),
    createdAt,
  });

  await repo.insertEvent(tx, {
    sessionId: current.id,
    type: 'created',
    fromStatus: null,
    toStatus: 'draft',
    actor: spec.actor,
    note: 'Seeded demo session',
    createdAt,
  });

  if (spec.status === 'scheduled') {
    const at = offset(now, spec.scheduledH ?? spec.createdH + 1);
    const updated = await repo.updateStatus(tx, current.id, 'draft', {
      status: 'scheduled',
      updatedAt: at,
    });
    if (updated) current = updated;
    await repo.insertEvent(tx, {
      sessionId: current.id,
      type: 'scheduled',
      fromStatus: 'draft',
      toStatus: 'scheduled',
      actor: spec.actor,
      note: 'Scheduled by operator',
      createdAt: at,
    });
  }

  if (spec.status === 'active' || spec.status === 'ended') {
    const publishedAt = offset(now, spec.publishedH ?? spec.startsAtH + 2);
    const updated = await repo.updateStatus(tx, current.id, 'draft', {
      status: 'active',
      updatedAt: publishedAt,
    });
    if (updated) current = updated;
    await repo.insertEvent(tx, {
      sessionId: current.id,
      type: 'published',
      fromStatus: 'draft',
      toStatus: 'active',
      actor: spec.actor,
      note: 'Published by operator',
      createdAt: publishedAt,
    });

    if (spec.status === 'ended') {
      const endedAt = offset(now, spec.endsAtH);
      const ended = await repo.updateStatus(tx, current.id, 'active', {
        status: 'ended',
        endedAt,
        updatedAt: endedAt,
      });
      if (ended) current = ended;
      await repo.insertEvent(tx, {
        sessionId: current.id,
        type: 'ended',
        fromStatus: 'active',
        toStatus: 'ended',
        actor: 'system',
        note: 'Window ended automatically',
        createdAt: endedAt,
      });
    }
  }

  if (spec.status === 'cancelled') {
    const at = offset(now, spec.cancelledH ?? spec.createdH + 1);
    const updated = await repo.updateStatus(tx, current.id, 'draft', {
      status: 'cancelled',
      updatedAt: at,
    });
    if (updated) current = updated;
    await repo.insertEvent(tx, {
      sessionId: current.id,
      type: 'cancelled',
      fromStatus: 'draft',
      toStatus: 'cancelled',
      actor: spec.actor,
      note: 'Cancelled before launch',
      createdAt: at,
    });
  }
}

/**
 * Seeds two synthetic demo workspaces with realistic sessions and audit
 * history relative to `now`. No-op when sessions already exist.
 */
export async function seedDemoData(pg: PGlite, now: Date = new Date()): Promise<boolean> {
  const existing = await pg.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM sessions');
  if ((existing.rows[0]?.count ?? 0) > 0) return false;

  const repo = new SessionRepository(pg);
  await repo.transaction(async (tx) => {
    for (const spec of SEED_SPECS) {
      await seedOne(repo, tx, spec, now);
    }
  });
  return true;
}
