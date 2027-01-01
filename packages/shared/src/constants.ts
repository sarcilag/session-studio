export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'active', 'ended', 'cancelled'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const DISCOUNT_TYPES = ['percentage', 'fixed'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const CAMPAIGN_ACTIONS = ['schedule', 'publish', 'unschedule', 'end', 'cancel'] as const;
export type CampaignAction = (typeof CAMPAIGN_ACTIONS)[number];

export const CREATE_INTENTS = ['draft', 'schedule', 'publish'] as const;
export type CreateIntent = (typeof CREATE_INTENTS)[number];

export const CAMPAIGN_EVENT_TYPES = [
  'created',
  'updated',
  'scheduled',
  'published',
  'unscheduled',
  'activated',
  'ended',
  'cancelled',
] as const;
export type CampaignEventType = (typeof CAMPAIGN_EVENT_TYPES)[number];

export const CATEGORY_IDS = ['electronics', 'home', 'fashion', 'beauty'] as const;
export type CategoryId = (typeof CATEGORY_IDS)[number];

export interface CategoryInfo {
  id: CategoryId;
  label: string;
  description: string;
  accent: string;
}

export const CATEGORIES: readonly CategoryInfo[] = [
  {
    id: 'electronics',
    label: 'Electronics',
    description: 'Audio, wearables and smart devices',
    accent: '#818cf8',
  },
  {
    id: 'home',
    label: 'Home & Living',
    description: 'Furniture, lighting and kitchen essentials',
    accent: '#2dd4bf',
  },
  {
    id: 'fashion',
    label: 'Fashion',
    description: 'Apparel, footwear and accessories',
    accent: '#f472b6',
  },
  {
    id: 'beauty',
    label: 'Beauty',
    description: 'Skincare, fragrance and personal care',
    accent: '#fbbf24',
  },
];

export interface MerchantOperator {
  name: string;
  role: string;
}

export interface MerchantInfo {
  id: string;
  name: string;
  tagline: string;
  initials: string;
  accent: string;
  operator: MerchantOperator;
  categories: readonly CategoryId[];
}

/**
 * Synthetic demo merchants. These are fictional storefronts created only for
 * this demo; they do not represent real clients or employers.
 */
export const MERCHANTS: readonly MerchantInfo[] = [
  {
    id: 'lumen',
    name: 'Lumen Home & Tech',
    tagline: 'Audio, smart home and everyday tech',
    initials: 'LH',
    accent: '#818cf8',
    operator: { name: 'Maya Chen', role: 'Store Operations' },
    categories: ['electronics', 'home'],
  },
  {
    id: 'atelier',
    name: 'Atelier Norte',
    tagline: 'Contemporary fashion and self-care',
    initials: 'AN',
    accent: '#f472b6',
    operator: { name: 'Diego Ríos', role: 'Store Operations' },
    categories: ['fashion', 'beauty'],
  },
];

export const DEFAULT_MERCHANT_ID = MERCHANTS[0]!.id;

/** Validation limits shared by the API, the BFF and the web forms. */
export const LIMITS = {
  titleMin: 3,
  titleMax: 80,
  descriptionMax: 280,
  percentageMin: 1,
  percentageMax: 90,
  fixedAmountMinCents: 100,
  fixedAmountMaxCents: 5_000_000,
  maxWindowDays: 120,
  pageSizeDefault: 8,
  pageSizeMax: 50,
  searchMax: 80,
} as const;

export const STATUS_LABELS: Record<CampaignStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  active: 'Live',
  ended: 'Ended',
  cancelled: 'Cancelled',
};

export const ACTION_LABELS: Record<CampaignAction, string> = {
  schedule: 'Schedule campaign',
  publish: 'Publish now',
  unschedule: 'Move back to draft',
  end: 'End campaign',
  cancel: 'Cancel campaign',
};

export const EVENT_LABELS: Record<CampaignEventType, string> = {
  created: 'Campaign created',
  updated: 'Draft updated',
  scheduled: 'Scheduled',
  published: 'Published',
  unscheduled: 'Moved back to draft',
  activated: 'Activated automatically',
  ended: 'Ended',
  cancelled: 'Cancelled',
};

export const TERMINAL_STATUSES: readonly CampaignStatus[] = ['ended', 'cancelled'];
export const SCHEDULABLE_STATUSES: readonly CampaignStatus[] = ['scheduled', 'active'];

export function isTerminalStatus(status: CampaignStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function isMerchantId(value: string): boolean {
  return MERCHANTS.some((merchant) => merchant.id === value);
}

export function getMerchant(id: string): MerchantInfo | undefined {
  return MERCHANTS.find((merchant) => merchant.id === id);
}

export function getCategory(id: string): CategoryInfo | undefined {
  return CATEGORIES.find((category) => category.id === id);
}
