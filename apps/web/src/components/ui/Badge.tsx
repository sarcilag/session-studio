import type { CampaignStatus, CategoryInfoPayload, DiscountType } from '@mcp/shared';
import { STATUS_LABELS } from '@mcp/shared';
import { cx } from '@/lib/cx';
import { formatDiscountLabel } from '@/lib/format';

const STATUS_STYLES: Record<CampaignStatus, { pill: string; dot: string; pulse: boolean }> = {
  draft: {
    pill: 'border-white/10 bg-white/[0.05] text-slate-200',
    dot: 'bg-slate-300',
    pulse: false,
  },
  scheduled: {
    pill: 'border-amber-300/20 bg-amber-400/10 text-amber-200',
    dot: 'bg-amber-300',
    pulse: false,
  },
  active: {
    pill: 'border-emerald-300/25 bg-emerald-400/10 text-emerald-200',
    dot: 'bg-emerald-300',
    pulse: true,
  },
  ended: {
    pill: 'border-white/[0.06] bg-white/[0.03] text-zinc-400',
    dot: 'bg-zinc-500',
    pulse: false,
  },
  cancelled: {
    pill: 'border-rose-300/20 bg-rose-400/10 text-rose-200',
    dot: 'bg-rose-300',
    pulse: false,
  },
};

export function StatusBadge({ status, className }: { status: CampaignStatus; className?: string }) {
  const style = STATUS_STYLES[status];
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
        style.pill,
        className,
      )}
    >
      <span
        className={cx(
          'h-1.5 w-1.5 rounded-full',
          style.dot,
          style.pulse && 'pulse-dot text-emerald-300',
        )}
        aria-hidden="true"
      />
      {STATUS_LABELS[status]}
    </span>
  );
}

export function CategoryChip({
  category,
  className,
}: {
  category: CategoryInfoPayload;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-slate-200',
        className,
      )}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: category.accent }}
        aria-hidden="true"
      />
      {category.label}
    </span>
  );
}

export function DiscountChip({
  type,
  value,
  className,
}: {
  type: DiscountType;
  value: number;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-[#cfc8ff]',
        className,
      )}
    >
      {formatDiscountLabel(type, value)}
    </span>
  );
}
