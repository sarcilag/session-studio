import type { DiscountType } from '@mcp/shared';

const DAY_MS = 86_400_000;

export function formatUsd(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

export function formatDiscountLabel(type: DiscountType, value: number): string {
  return type === 'percentage' ? `${value}% off` : `${formatUsd(value)} off`;
}

/** Short value for offer badges: "20%" or "$25.00". */
export function formatDiscountValue(type: DiscountType, value: number): string {
  return type === 'percentage' ? `${value}%` : formatUsd(value);
}

/** Text for the offer badge on the storefront: "20% OFF" or "$25 OFF". */
export function formatDiscountBadge(type: DiscountType, value: number): string {
  if (type === 'percentage') return `${value}% OFF`;
  const dollars = value % 100 === 0 ? `$${value / 100}` : formatUsd(value);
  return `${dollars} OFF`;
}

export function formatDate(iso: string, options: { year?: boolean } = {}): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(options.year ? { year: 'numeric' as const } : {}),
  }).format(date);
}

export function formatDateTime(iso: string, options: { year?: boolean } = {}): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(options.year ? { year: 'numeric' as const } : {}),
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatDateRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '—';
  if (start.getFullYear() === end.getFullYear()) {
    return `${formatDate(startIso)} – ${formatDate(endIso, { year: true })}`;
  }
  return `${formatDate(startIso, { year: true })} – ${formatDate(endIso, { year: true })}`;
}

export function formatRelative(iso: string, nowMs: number = Date.now()): string {
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '—';
  const diff = target - nowMs;
  const future = diff > 0;
  const abs = Math.abs(diff);

  let value: string;
  if (abs < 60_000) {
    return 'just now';
  } else if (abs < 3_600_000) {
    value = `${Math.floor(abs / 60_000)} min`;
  } else if (abs < 86_400_000) {
    value = `${Math.floor(abs / 3_600_000)} h`;
  } else if (abs < 14 * DAY_MS) {
    const days = Math.floor(abs / DAY_MS);
    value = `${days} day${days === 1 ? '' : 's'}`;
  } else {
    return formatDate(iso, { year: true });
  }
  return future ? `in ${value}` : `${value} ago`;
}

/** Countdown used on cards and detail pages: "in 12 days", "in 5 h", "Ended". */
export function formatCountdown(iso: string, nowMs: number = Date.now()): string {
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '—';
  const diff = target - nowMs;
  if (diff <= 0) return 'Ended';
  if (diff >= DAY_MS) {
    const days = Math.ceil(diff / DAY_MS);
    return `in ${days} day${days === 1 ? '' : 's'}`;
  }
  if (diff >= 3_600_000) {
    const hours = Math.floor(diff / 3_600_000);
    return `in ${hours} h`;
  }
  const minutes = Math.max(1, Math.ceil(diff / 60_000));
  return `in ${minutes} min`;
}

export function daysLeft(iso: string, nowMs: number = Date.now()): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - nowMs) / DAY_MS));
}

export function durationDays(startIso: string, endIso: string): number {
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (Number.isNaN(ms) || ms <= 0) return 0;
  return Math.max(1, Math.round(ms / DAY_MS));
}

export function percentElapsed(
  startIso: string,
  endIso: string,
  nowMs: number = Date.now(),
): number {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return 0;
  const pct = ((nowMs - start) / (end - start)) * 100;
  return Math.min(100, Math.max(0, Math.round(pct)));
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** ISO timestamp → value for <input type="datetime-local"> in the user's local time. */
export function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** Local datetime-local value → ISO UTC timestamp (empty string when invalid). */
export function fromDatetimeLocalValue(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

export function localTimezoneLabel(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';
  } catch {
    return 'local time';
  }
}

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function clampText(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}
