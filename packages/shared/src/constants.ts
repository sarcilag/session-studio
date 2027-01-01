export const SESSION_STATUSES = ['draft', 'scheduled', 'active', 'ended', 'cancelled'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const SESSION_ACTIONS = ['schedule', 'publish', 'unschedule', 'end', 'cancel'] as const;
export type SessionAction = (typeof SESSION_ACTIONS)[number];

export const CREATE_INTENTS = ['draft', 'schedule', 'publish'] as const;
export type CreateIntent = (typeof CREATE_INTENTS)[number];

export const SESSION_EVENT_TYPES = [
  'created',
  'updated',
  'scheduled',
  'published',
  'unscheduled',
  'activated',
  'ended',
  'cancelled',
] as const;
export type SessionEventType = (typeof SESSION_EVENT_TYPES)[number];

export const TRACK_IDS = ['data', 'product', 'design', 'leadership'] as const;
export type TrackId = (typeof TRACK_IDS)[number];

export interface TrackInfo {
  id: TrackId;
  label: string;
  description: string;
  accent: string;
}

export const TRACKS: readonly TrackInfo[] = [
  {
    id: 'data',
    label: 'Data & AI',
    description: 'Analytics, SQL and applied machine learning',
    accent: '#818cf8',
  },
  {
    id: 'product',
    label: 'Product',
    description: 'Discovery, delivery and product strategy',
    accent: '#2dd4bf',
  },
  {
    id: 'design',
    label: 'Design',
    description: 'UX research, interface and design systems',
    accent: '#f472b6',
  },
  {
    id: 'leadership',
    label: 'Leadership',
    description: 'Coaching, communication and team practices',
    accent: '#fbbf24',
  },
];

export interface WorkspaceOperator {
  name: string;
  role: string;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  tagline: string;
  initials: string;
  accent: string;
  operator: WorkspaceOperator;
  tracks: readonly TrackId[];
}

/**
 * Synthetic demo workspaces. These are fictional learning providers created
 * only for this demo; they do not represent real clients or employers.
 */
export const WORKSPACES: readonly WorkspaceInfo[] = [
  {
    id: 'northstar',
    name: 'Northstar Academy',
    tagline: 'Hands-on workshops for data and product teams',
    initials: 'NA',
    accent: '#818cf8',
    operator: { name: 'Maya Chen', role: 'Program Operations' },
    tracks: ['data', 'product'],
  },
  {
    id: 'harbor',
    name: 'Harbor Design Lab',
    tagline: 'Design and leadership workshops for product teams',
    initials: 'HD',
    accent: '#f472b6',
    operator: { name: 'Diego Ríos', role: 'Program Operations' },
    tracks: ['design', 'leadership'],
  },
];

export const DEFAULT_WORKSPACE_ID = WORKSPACES[0]!.id;

/** Validation limits shared by the API, the BFF and the web forms. */
export const LIMITS = {
  titleMin: 3,
  titleMax: 80,
  descriptionMax: 280,
  capacityMin: 1,
  capacityMax: 500,
  maxWindowDays: 120,
  pageSizeDefault: 8,
  pageSizeMax: 50,
  searchMax: 80,
} as const;

export const STATUS_LABELS: Record<SessionStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  active: 'Live',
  ended: 'Ended',
  cancelled: 'Cancelled',
};

export const ACTION_LABELS: Record<SessionAction, string> = {
  schedule: 'Schedule session',
  publish: 'Publish now',
  unschedule: 'Move back to draft',
  end: 'End session',
  cancel: 'Cancel session',
};

export const EVENT_LABELS: Record<SessionEventType, string> = {
  created: 'Session created',
  updated: 'Draft updated',
  scheduled: 'Scheduled',
  published: 'Published',
  unscheduled: 'Moved back to draft',
  activated: 'Activated automatically',
  ended: 'Ended',
  cancelled: 'Cancelled',
};

export const TERMINAL_STATUSES: readonly SessionStatus[] = ['ended', 'cancelled'];
export const SCHEDULABLE_STATUSES: readonly SessionStatus[] = ['scheduled', 'active'];

export function isTerminalStatus(status: SessionStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function isWorkspaceId(value: string): boolean {
  return WORKSPACES.some((workspace) => workspace.id === value);
}

export function getWorkspace(id: string): WorkspaceInfo | undefined {
  return WORKSPACES.find((workspace) => workspace.id === id);
}

export function getTrack(id: string): TrackInfo | undefined {
  return TRACKS.find((track) => track.id === id);
}
