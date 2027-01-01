import type { PGlite } from '@electric-sql/pglite';
import type { CampaignStatus, CategoryId, DiscountType } from '@mcp/shared';
import type { Db } from './db';
import { CampaignRepository } from './repository';

interface SeedSpec {
  merchantId: string;
  actor: string;
  title: string;
  description: string;
  category: CategoryId;
  discountType: DiscountType;
  discountValue: number;
  /** Dates and lifecycle timestamps are offsets in hours relative to "now". */
  startsAtH: number;
  endsAtH: number;
  createdH: number;
  status: CampaignStatus;
  publishedH?: number;
  scheduledH?: number;
  cancelledH?: number;
}

const SEED_SPECS: SeedSpec[] = [
  // ── Lumen Home & Tech (operator: Maya Chen) ──────────────────────────────
  {
    merchantId: 'lumen',
    actor: 'Maya Chen',
    title: 'Winter Audio Drop',
    description: '20% off headphones, earbuds and speakers for the winter season.',
    category: 'electronics',
    discountType: 'percentage',
    discountValue: 20,
    startsAtH: -48,
    endsAtH: 288,
    createdH: -216,
    publishedH: -48,
    status: 'active',
  },
  {
    merchantId: 'lumen',
    actor: 'Maya Chen',
    title: 'Smart Home Refresh',
    description: '15% off smart plugs, bulbs and sensors to start the year connected.',
    category: 'home',
    discountType: 'percentage',
    discountValue: 15,
    startsAtH: 72,
    endsAtH: 240,
    createdH: -24,
    scheduledH: -20,
    status: 'scheduled',
  },
  {
    merchantId: 'lumen',
    actor: 'Maya Chen',
    title: 'Member Preview: Noise-Cancelling',
    description: 'Early access for members: 10% off the next noise-cancelling launch.',
    category: 'electronics',
    discountType: 'percentage',
    discountValue: 10,
    startsAtH: 336,
    endsAtH: 504,
    createdH: -4,
    status: 'draft',
  },
  {
    merchantId: 'lumen',
    actor: 'Maya Chen',
    title: 'Black Friday Audio',
    description: '$25 off select audio bundles for Black Friday.',
    category: 'electronics',
    discountType: 'fixed',
    discountValue: 2500,
    startsAtH: -960,
    endsAtH: -240,
    createdH: -1320,
    publishedH: -958,
    status: 'ended',
  },
  {
    merchantId: 'lumen',
    actor: 'Maya Chen',
    title: 'Flash Sale Test',
    description: 'Internal test campaign — never launched.',
    category: 'home',
    discountType: 'percentage',
    discountValue: 30,
    startsAtH: 144,
    endsAtH: 192,
    createdH: -144,
    cancelledH: -120,
    status: 'cancelled',
  },
  // ── Atelier Norte (operator: Diego Ríos) ─────────────────────────────────
  {
    merchantId: 'atelier',
    actor: 'Diego Ríos',
    title: 'New Season Edit',
    description: '25% off new arrivals in outerwear and knitwear.',
    category: 'fashion',
    discountType: 'percentage',
    discountValue: 25,
    startsAtH: -24,
    endsAtH: 336,
    createdH: -120,
    publishedH: -23,
    status: 'active',
  },
  {
    merchantId: 'atelier',
    actor: 'Diego Ríos',
    title: 'Beauty Weekend',
    description: '$10 off orders over $60 in skincare and fragrance.',
    category: 'beauty',
    discountType: 'fixed',
    discountValue: 1000,
    startsAtH: 120,
    endsAtH: 192,
    createdH: -48,
    scheduledH: -40,
    status: 'scheduled',
  },
  {
    merchantId: 'atelier',
    actor: 'Diego Ríos',
    title: 'Loyalty Early Access',
    description: 'Members get 15% off the spring capsule before anyone else.',
    category: 'fashion',
    discountType: 'percentage',
    discountValue: 15,
    startsAtH: 480,
    endsAtH: 648,
    createdH: -3,
    status: 'draft',
  },
  {
    merchantId: 'atelier',
    actor: 'Diego Ríos',
    title: 'Summer Linen Capsule',
    description: '20% off the linen collection at the end of the season.',
    category: 'fashion',
    discountType: 'percentage',
    discountValue: 20,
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

async function seedOne(repo: CampaignRepository, tx: Db, spec: SeedSpec, now: Date): Promise<void> {
  const createdAt = offset(now, spec.createdH);
  let campaign = await repo.insertCampaign(tx, {
    merchantId: spec.merchantId,
    title: spec.title,
    description: spec.description,
    category: spec.category,
    discountType: spec.discountType,
    discountValue: spec.discountValue,
    startsAt: offset(now, spec.startsAtH),
    endsAt: offset(now, spec.endsAtH),
    createdAt,
  });

  await repo.insertEvent(tx, {
    campaignId: campaign.id,
    type: 'created',
    fromStatus: null,
    toStatus: 'draft',
    actor: spec.actor,
    note: 'Seeded demo campaign',
    createdAt,
  });

  if (spec.status === 'scheduled') {
    const at = offset(now, spec.scheduledH ?? spec.createdH + 1);
    const updated = await repo.updateStatus(tx, campaign.id, 'draft', {
      status: 'scheduled',
      updatedAt: at,
    });
    if (updated) campaign = updated;
    await repo.insertEvent(tx, {
      campaignId: campaign.id,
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
    const updated = await repo.updateStatus(tx, campaign.id, 'draft', {
      status: 'active',
      updatedAt: publishedAt,
    });
    if (updated) campaign = updated;
    await repo.insertEvent(tx, {
      campaignId: campaign.id,
      type: 'published',
      fromStatus: 'draft',
      toStatus: 'active',
      actor: spec.actor,
      note: 'Published by operator',
      createdAt: publishedAt,
    });

    if (spec.status === 'ended') {
      const endedAt = offset(now, spec.endsAtH);
      const ended = await repo.updateStatus(tx, campaign.id, 'active', {
        status: 'ended',
        endedAt,
        updatedAt: endedAt,
      });
      if (ended) campaign = ended;
      await repo.insertEvent(tx, {
        campaignId: campaign.id,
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
    const updated = await repo.updateStatus(tx, campaign.id, 'draft', {
      status: 'cancelled',
      updatedAt: at,
    });
    if (updated) campaign = updated;
    await repo.insertEvent(tx, {
      campaignId: campaign.id,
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
 * Seeds two synthetic demo merchants with realistic campaigns and audit
 * history relative to `now`. No-op when campaigns already exist.
 */
export async function seedDemoData(pg: PGlite, now: Date = new Date()): Promise<boolean> {
  const existing = await pg.query<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM campaigns',
  );
  if ((existing.rows[0]?.count ?? 0) > 0) return false;

  const repo = new CampaignRepository(pg);
  await repo.transaction(async (tx) => {
    for (const spec of SEED_SPECS) {
      await seedOne(repo, tx, spec, now);
    }
  });
  return true;
}
