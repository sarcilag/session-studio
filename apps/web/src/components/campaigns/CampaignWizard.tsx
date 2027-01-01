'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  BadgeDollarSign,
  CalendarClock,
  Check,
  CircleAlert,
  FilePenLine,
  Megaphone,
  Percent,
  Save,
  Sparkles,
} from 'lucide-react';
import {
  campaignFieldsSchema,
  type Campaign,
  type CampaignMutationResponse,
  type CategoryId,
  type CreateCampaignRequest,
  type CreateIntent,
  type DiscountType,
  type ProblemDetails,
} from '@mcp/shared';
import { Button, buttonStyles } from '@/components/ui/Button';
import { CategoryChip, DiscountChip } from '@/components/ui/Badge';
import { PageHeader, ProblemBanner } from '@/components/ui/States';
import { apiFetch, ApiClientError } from '@/lib/api';
import { cx } from '@/lib/cx';
import {
  durationDays,
  formatCountdown,
  formatDateRange,
  formatDiscountLabel,
  formatDiscountValue,
  fromDatetimeLocalValue,
  localTimezoneLabel,
  toDatetimeLocalValue,
} from '@/lib/format';
import { useApp, useSession } from '@/providers/AppProvider';
import { useToast } from '@/providers/ToastProvider';

type StepNumber = 1 | 2 | 3;

interface FormState {
  title: string;
  description: string;
  category: CategoryId;
  discountType: DiscountType;
  discountValueInput: string;
  startsAt: string;
  endsAt: string;
}

interface Payload {
  title: string;
  description: string;
  category: CategoryId;
  discountType: DiscountType;
  discountValue: number;
  startsAt: string;
  endsAt: string;
}

const STEP_FIELDS: Record<StepNumber, string[]> = {
  1: ['title', 'description', 'category'],
  2: ['discountValue'],
  3: ['startsAt', 'endsAt'],
};

const STEPS: Array<{
  n: StepNumber;
  label: string;
  hint: string;
  icon: typeof FilePenLine;
}> = [
  { n: 1, label: 'Basics', hint: 'Name & category', icon: FilePenLine },
  { n: 2, label: 'Offer', hint: 'Discount value', icon: Percent },
  { n: 3, label: 'Schedule', hint: 'Dates & review', icon: CalendarClock },
];

const PERCENTAGE_PRESETS = [10, 15, 20, 25, 30];
const FIXED_PRESETS = [5, 10, 15, 25];

function defaultWindow(): { startsAt: string; endsAt: string } {
  const start = new Date();
  start.setDate(start.getDate() + 1);
  start.setHours(9, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 14);
  end.setHours(23, 59, 0, 0);
  return {
    startsAt: toDatetimeLocalValue(start.toISOString()),
    endsAt: toDatetimeLocalValue(end.toISOString()),
  };
}

function initialCreateState(category: CategoryId): FormState {
  return {
    title: '',
    description: '',
    category,
    discountType: 'percentage',
    discountValueInput: '15',
    ...defaultWindow(),
  };
}

function initialEditState(campaign: Campaign): FormState {
  return {
    title: campaign.title,
    description: campaign.description ?? '',
    category: campaign.category,
    discountType: campaign.discountType,
    discountValueInput:
      campaign.discountType === 'percentage'
        ? String(campaign.discountValue)
        : (campaign.discountValue / 100).toFixed(2),
    startsAt: toDatetimeLocalValue(campaign.startsAt),
    endsAt: toDatetimeLocalValue(campaign.endsAt),
  };
}

function buildPayload(form: FormState): Payload {
  const numeric =
    form.discountValueInput.trim() === '' ? Number.NaN : Number(form.discountValueInput);
  const discountValue = form.discountType === 'percentage' ? numeric : Math.round(numeric * 100);
  return {
    title: form.title,
    description: form.description,
    category: form.category,
    discountType: form.discountType,
    discountValue,
    startsAt: fromDatetimeLocalValue(form.startsAt),
    endsAt: fromDatetimeLocalValue(form.endsAt),
  };
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `campaign-${crypto.randomUUID()}`;
  }
  return `campaign-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface CampaignWizardProps {
  mode: 'create' | 'edit';
  campaign?: Campaign;
}

export function CampaignWizard({ mode, campaign }: CampaignWizardProps) {
  const router = useRouter();
  const { merchantId } = useApp();
  const session = useSession();
  const { toast } = useToast();

  const [step, setStep] = useState<StepNumber>(1);
  const [form, setForm] = useState<FormState>(() =>
    mode === 'edit' && campaign
      ? initialEditState(campaign)
      : initialCreateState(session.categories[0]?.id ?? 'electronics'),
  );
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<ProblemDetails | null>(null);
  const [submitting, setSubmitting] = useState<CreateIntent | 'save' | null>(null);
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  const { errors, payload } = useMemo(() => validate(form), [form]);

  const errorFor = useCallback(
    (field: string): string | undefined => {
      if (serverErrors[field]) return serverErrors[field];
      if (!attempted && !touched[field]) return undefined;
      return errors[field];
    },
    [attempted, errors, serverErrors, touched],
  );

  const updateField = useCallback(<K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setServerErrors({});
    setSubmitError(null);
  }, []);

  const markTouched = useCallback((field: string) => {
    setTouched((current) => ({ ...current, [field]: true }));
  }, []);

  const stepErrors = (target: StepNumber): string[] =>
    STEP_FIELDS[target]
      .filter((field) => Boolean(errors[field]))
      .map((field) => errors[field] as string);

  const goNext = () => {
    setAttempted(true);
    if (stepErrors(step).length > 0) return;
    setAttempted(false);
    setStep((current) => (current < 3 ? ((current + 1) as StepNumber) : current));
  };

  const goBack = () => {
    setAttempted(false);
    setStep((current) => (current > 1 ? ((current - 1) as StepNumber) : current));
  };

  const jumpToFirstError = (): boolean => {
    for (const candidate of [1, 2, 3] as StepNumber[]) {
      if (stepErrors(candidate).length > 0) {
        setStep(candidate);
        setAttempted(true);
        return true;
      }
    }
    return false;
  };

  const submitCreate = async (intent: CreateIntent) => {
    if (jumpToFirstError()) {
      toast({
        variant: 'error',
        title: 'Please review the highlighted fields',
        description: 'A few details need attention before this campaign can be saved.',
      });
      return;
    }
    const signature = JSON.stringify({ payload, intent });
    if (!idempotencyRef.current || idempotencyRef.current.signature !== signature) {
      idempotencyRef.current = { signature, key: generateIdempotencyKey() };
    }

    setSubmitting(intent);
    setSubmitError(null);
    try {
      const body: CreateCampaignRequest = { ...payload, intent };
      const response = await apiFetch<CampaignMutationResponse>('/api/v1/campaigns', {
        method: 'POST',
        merchantId,
        body,
        idempotencyKey: idempotencyRef.current.key,
      });
      const created = response.campaign;
      const successCopy: Record<CreateIntent, { title: string; description: string }> = {
        draft: {
          title: 'Draft saved',
          description: `“${created.title}” is ready whenever you want to launch it.`,
        },
        schedule: {
          title: 'Campaign scheduled',
          description: `“${created.title}” will go live automatically on its start date.`,
        },
        publish: {
          title: 'Campaign is live',
          description: `“${created.title}” is now visible on your storefront.`,
        },
      };
      toast({ variant: 'success', ...successCopy[intent] });
      router.push(`/campaigns/detail?id=${created.id}`);
    } catch (caught) {
      handleSubmitError(caught);
    } finally {
      setSubmitting(null);
    }
  };

  const submitEdit = async () => {
    if (!campaign) return;
    if (jumpToFirstError()) {
      toast({
        variant: 'error',
        title: 'Please review the highlighted fields',
        description: 'A few details need attention before saving.',
      });
      return;
    }
    setSubmitting('save');
    setSubmitError(null);
    try {
      const response = await apiFetch<CampaignMutationResponse>(
        `/api/v1/campaigns/${campaign.id}`,
        { method: 'PATCH', merchantId, body: payload },
      );
      toast({
        variant: 'success',
        title: 'Draft updated',
        description: `“${response.campaign.title}” has your latest changes.`,
      });
      router.push(`/campaigns/detail?id=${campaign.id}`);
    } catch (caught) {
      handleSubmitError(caught);
    } finally {
      setSubmitting(null);
    }
  };

  const handleSubmitError = (caught: unknown) => {
    if (caught instanceof ApiClientError) {
      setSubmitError(caught.problem);
      if (caught.problem.status === 422 && caught.problem.errors?.length) {
        const next: Record<string, string> = {};
        for (const issue of caught.problem.errors) {
          const field = issue.path.split('.')[0] ?? '';
          if (field && !next[field]) next[field] = issue.message;
        }
        setServerErrors(next);
        const firstStep = ([1, 2, 3] as StepNumber[]).find((candidate) =>
          STEP_FIELDS[candidate].some((field) => next[field]),
        );
        if (firstStep) setStep(firstStep);
      }
      toast({
        variant: 'error',
        title: caught.problem.title,
        description: caught.displayMessage,
      });
      return;
    }
    toast({
      variant: 'error',
      title: 'Unexpected error',
      description: 'Something went wrong while saving the campaign. Please try again.',
    });
  };

  const nowMs = Date.now();
  const startsMs = payload.startsAt ? Date.parse(payload.startsAt) : Number.NaN;
  const endsMs = payload.endsAt ? Date.parse(payload.endsAt) : Number.NaN;
  const datesValid = !Number.isNaN(startsMs) && !Number.isNaN(endsMs) && endsMs > startsMs;
  const windowContainsNow = datesValid && startsMs <= nowMs && nowMs < endsMs;
  const windowInFuture = datesValid && startsMs > nowMs;
  const windowEnded = datesValid && endsMs <= nowMs;
  const schedulingEnabled = session.features.scheduling;

  const primaryIntent: CreateIntent | null =
    mode === 'create'
      ? windowContainsNow
        ? 'publish'
        : windowInFuture && schedulingEnabled
          ? 'schedule'
          : null
      : null;
  const primaryLabel = windowContainsNow
    ? 'Publish now'
    : windowInFuture && schedulingEnabled
      ? 'Schedule campaign'
      : 'Save as draft';

  const categoryInfo = session.categories.find((item) => item.id === form.category);
  const previewTitle = form.title.trim() || 'Your campaign title';
  const previewDiscount = datesValid
    ? formatDiscountLabel(form.discountType, payload.discountValue)
    : formatDiscountLabel(
        form.discountType,
        Number.isFinite(payload.discountValue)
          ? payload.discountValue
          : form.discountType === 'percentage'
            ? 0
            : 0,
      );
  const previewValue =
    Number.isFinite(payload.discountValue) && payload.discountValue > 0
      ? formatDiscountValue(form.discountType, payload.discountValue)
      : form.discountType === 'percentage'
        ? '—'
        : '$—';

  return (
    <div className="space-y-6 animate-rise">
      <div>
        <Link
          href={mode === 'edit' && campaign ? `/campaigns/detail?id=${campaign.id}` : '/campaigns'}
          className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          {mode === 'edit' ? 'Back to campaign' : 'Back to campaigns'}
        </Link>
      </div>

      <PageHeader
        eyebrow={mode === 'edit' ? 'Edit draft' : 'Campaign builder'}
        title={mode === 'edit' ? 'Edit draft campaign' : 'Create a new campaign'}
        description={
          mode === 'edit'
            ? 'Update the offer, window or details. Changes only apply while the campaign is a draft.'
            : 'Three quick steps: describe the campaign, set the offer, then pick when it runs.'
        }
      />

      {submitError ? <ProblemBanner problem={submitError} /> : null}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="glass-card rounded-3xl p-5 sm:p-7">
          {/* Stepper */}
          <ol className="mb-8 flex items-center gap-2 sm:gap-3" aria-label="Campaign steps">
            {STEPS.map((item, index) => {
              const state = step === item.n ? 'current' : step > item.n ? 'done' : 'todo';
              const Icon = item.icon;
              return (
                <li key={item.n} className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    disabled={state !== 'done'}
                    onClick={() => {
                      if (state === 'done') {
                        setAttempted(false);
                        setStep(item.n);
                      }
                    }}
                    aria-current={state === 'current' ? 'step' : undefined}
                    className={cx(
                      'flex min-w-0 items-center gap-2.5 rounded-xl text-left transition-opacity sm:gap-3',
                      state === 'done' ? 'cursor-pointer hover:opacity-90' : 'cursor-default',
                    )}
                  >
                    <span
                      className={cx(
                        'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-sm font-semibold transition-colors',
                        state === 'current' &&
                          'border-accent/60 bg-accent/20 text-white shadow-[0_0_24px_-6px_rgba(139,123,255,0.8)]',
                        state === 'done' &&
                          'border-emerald-300/30 bg-emerald-400/15 text-emerald-200',
                        state === 'todo' && 'border-line bg-white/[0.03] text-faint',
                      )}
                    >
                      {state === 'done' ? (
                        <Check aria-hidden="true" className="h-4 w-4" />
                      ) : (
                        <Icon aria-hidden="true" className="h-4 w-4" />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span
                        className={cx(
                          'block truncate text-sm font-medium',
                          state === 'todo' ? 'text-faint' : 'text-ink',
                        )}
                      >
                        {item.label}
                      </span>
                      <span className="hidden text-xs text-faint sm:block">{item.hint}</span>
                    </span>
                  </button>
                  {index < STEPS.length - 1 ? (
                    <span
                      aria-hidden="true"
                      className={cx(
                        'hidden h-px flex-1 sm:block',
                        step > item.n ? 'bg-accent/50' : 'bg-line',
                      )}
                    />
                  ) : null}
                </li>
              );
            })}
          </ol>

          {/* Step 1 — Basics */}
          {step === 1 ? (
            <div className="space-y-6 animate-fade">
              <div>
                <label htmlFor="campaign-title" className="mb-2 block text-sm font-medium text-ink">
                  Campaign title
                </label>
                <input
                  id="campaign-title"
                  type="text"
                  value={form.title}
                  maxLength={80}
                  onChange={(event) => updateField('title', event.target.value)}
                  onBlur={() => markTouched('title')}
                  placeholder="e.g. Winter Audio Drop"
                  aria-invalid={errorFor('title') ? 'true' : undefined}
                  aria-describedby={
                    errorFor('title') ? 'campaign-title-error' : 'campaign-title-hint'
                  }
                  className="field"
                />
                <div className="mt-1.5 flex items-start justify-between gap-4">
                  {errorFor('title') ? (
                    <p id="campaign-title-error" className="text-xs text-rose-300">
                      {errorFor('title')}
                    </p>
                  ) : (
                    <p id="campaign-title-hint" className="text-xs text-faint">
                      Shoppers see this name on your storefront and offer cards.
                    </p>
                  )}
                  <span className="shrink-0 font-mono text-xs text-faint">
                    {form.title.length}/80
                  </span>
                </div>
              </div>

              <div>
                <span className="mb-2 block text-sm font-medium text-ink">Category</span>
                <div
                  role="radiogroup"
                  aria-label="Campaign category"
                  className="grid gap-3 sm:grid-cols-2"
                >
                  {session.categories.map((category) => {
                    const selected = form.category === category.id;
                    return (
                      <button
                        key={category.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => updateField('category', category.id)}
                        className={cx(
                          'flex items-start gap-3 rounded-2xl border p-4 text-left transition-all duration-200',
                          selected
                            ? 'border-accent/60 bg-accent/10 shadow-[0_0_0_1px_rgba(139,123,255,0.35)]'
                            : 'border-line bg-white/[0.02] hover:border-line-strong hover:bg-white/[0.04]',
                        )}
                      >
                        <span
                          className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold"
                          style={{
                            backgroundColor: `${category.accent}26`,
                            color: category.accent,
                          }}
                          aria-hidden="true"
                        >
                          {category.label.slice(0, 2).toUpperCase()}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-ink">
                            {category.label}
                          </span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                            {category.description}
                          </span>
                        </span>
                        <span
                          className={cx(
                            'ml-auto mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                            selected ? 'border-accent bg-accent text-white' : 'border-line-strong',
                          )}
                          aria-hidden="true"
                        >
                          {selected ? <Check className="h-3 w-3" /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-faint">
                  Only categories enabled for your merchant are available here.
                </p>
              </div>

              <div>
                <label
                  htmlFor="campaign-description"
                  className="mb-2 block text-sm font-medium text-ink"
                >
                  Internal notes <span className="font-normal text-faint">(optional)</span>
                </label>
                <textarea
                  id="campaign-description"
                  value={form.description}
                  maxLength={280}
                  rows={3}
                  onChange={(event) => updateField('description', event.target.value)}
                  onBlur={() => markTouched('description')}
                  placeholder="What is this campaign about? Shoppers see this copy under the title."
                  aria-invalid={errorFor('description') ? 'true' : undefined}
                  className="field resize-y"
                />
                <div className="mt-1.5 flex items-start justify-between gap-4">
                  {errorFor('description') ? (
                    <p className="text-xs text-rose-300">{errorFor('description')}</p>
                  ) : (
                    <span />
                  )}
                  <span className="shrink-0 font-mono text-xs text-faint">
                    {form.description.length}/280
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          {/* Step 2 — Offer */}
          {step === 2 ? (
            <div className="space-y-6 animate-fade">
              <div>
                <span className="mb-2 block text-sm font-medium text-ink">Discount type</span>
                <div
                  role="radiogroup"
                  aria-label="Discount type"
                  className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-black/20 p-1.5"
                >
                  {[
                    {
                      value: 'percentage' as const,
                      label: 'Percentage',
                      hint: '% off',
                      icon: Percent,
                    },
                    {
                      value: 'fixed' as const,
                      label: 'Fixed amount',
                      hint: '$ off',
                      icon: BadgeDollarSign,
                    },
                  ].map((option) => {
                    const selected = form.discountType === option.value;
                    const Icon = option.icon;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          updateField('discountType', option.value);
                          updateField(
                            'discountValueInput',
                            option.value === 'percentage' ? '15' : '10.00',
                          );
                        }}
                        className={cx(
                          'flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-sm font-medium transition-all duration-200',
                          selected
                            ? 'bg-gradient-to-r from-accent/25 to-accent/10 text-ink shadow-[inset_0_0_0_1px_rgba(139,123,255,0.4)]'
                            : 'text-muted hover:bg-white/[0.04] hover:text-ink',
                        )}
                      >
                        <Icon aria-hidden="true" className="h-4 w-4" />
                        <span>{option.label}</span>
                        <span className="hidden text-xs text-faint sm:inline">{option.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label htmlFor="discount-value" className="mb-2 block text-sm font-medium text-ink">
                  {form.discountType === 'percentage' ? 'Percentage off' : 'Amount off'}
                </label>
                <div className="relative max-w-xs">
                  {form.discountType === 'fixed' ? (
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-muted">
                      $
                    </span>
                  ) : null}
                  <input
                    id="discount-value"
                    type="number"
                    inputMode="decimal"
                    min={form.discountType === 'percentage' ? 1 : 1}
                    max={form.discountType === 'percentage' ? 90 : 50000}
                    step={form.discountType === 'percentage' ? 1 : 0.01}
                    value={form.discountValueInput}
                    onChange={(event) => updateField('discountValueInput', event.target.value)}
                    onBlur={() => markTouched('discountValue')}
                    aria-invalid={errorFor('discountValue') ? 'true' : undefined}
                    aria-describedby={
                      errorFor('discountValue') ? 'discount-value-error' : 'discount-value-hint'
                    }
                    className={cx(
                      'field font-mono text-lg',
                      form.discountType === 'fixed' && 'pl-8',
                    )}
                  />
                  {form.discountType === 'percentage' ? (
                    <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-muted">
                      %
                    </span>
                  ) : null}
                </div>
                {errorFor('discountValue') ? (
                  <p id="discount-value-error" className="mt-1.5 text-xs text-rose-300">
                    {errorFor('discountValue')}
                  </p>
                ) : (
                  <p id="discount-value-hint" className="mt-1.5 text-xs text-faint">
                    {form.discountType === 'percentage'
                      ? 'Whole numbers from 1% to 90%.'
                      : 'Between $1.00 and $50,000.00, up to two decimals.'}
                  </p>
                )}
              </div>

              <div>
                <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-faint">
                  Quick presets
                </span>
                <div className="flex flex-wrap gap-2">
                  {(form.discountType === 'percentage' ? PERCENTAGE_PRESETS : FIXED_PRESETS).map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          updateField(
                            'discountValueInput',
                            form.discountType === 'percentage' ? String(preset) : preset.toFixed(2),
                          )
                        }
                        className={cx(
                          'rounded-full border px-3.5 py-1.5 text-sm font-medium transition-all duration-200',
                          form.discountValueInput ===
                            (form.discountType === 'percentage'
                              ? String(preset)
                              : preset.toFixed(2))
                            ? 'border-accent/50 bg-accent/15 text-white'
                            : 'border-line bg-white/[0.02] text-muted hover:border-line-strong hover:text-ink',
                        )}
                      >
                        {form.discountType === 'percentage' ? `${preset}%` : `$${preset}`}
                      </button>
                    ),
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-accent/20 bg-accent/[0.07] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#b9b0ff]">
                  <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                  What shoppers will see
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <span className="font-mono text-2xl font-semibold text-white">
                    {Number.isFinite(payload.discountValue) && payload.discountValue > 0
                      ? previewDiscount
                      : 'Set a value'}
                  </span>
                  {categoryInfo ? (
                    <span className="text-sm text-muted">on {categoryInfo.label}</span>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {/* Step 3 — Schedule & review */}
          {step === 3 ? (
            <div className="space-y-6 animate-fade">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="starts-at" className="mb-2 block text-sm font-medium text-ink">
                    Starts
                  </label>
                  <input
                    id="starts-at"
                    type="datetime-local"
                    value={form.startsAt}
                    onChange={(event) => updateField('startsAt', event.target.value)}
                    onBlur={() => markTouched('startsAt')}
                    aria-invalid={errorFor('startsAt') ? 'true' : undefined}
                    className="field font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="ends-at" className="mb-2 block text-sm font-medium text-ink">
                    Ends
                  </label>
                  <input
                    id="ends-at"
                    type="datetime-local"
                    value={form.endsAt}
                    onChange={(event) => updateField('endsAt', event.target.value)}
                    onBlur={() => markTouched('endsAt')}
                    aria-invalid={errorFor('endsAt') ? 'true' : undefined}
                    className="field font-mono text-sm"
                  />
                </div>
              </div>
              <p className="-mt-3 text-xs text-faint">
                Times use your local timezone ({localTimezoneLabel()}). Campaigns can run for up to
                120 days.
              </p>

              {errorFor('startsAt') || errorFor('endsAt') ? (
                <p className="flex items-start gap-2 rounded-xl border border-rose-400/25 bg-rose-500/[0.08] px-3.5 py-2.5 text-sm text-rose-100">
                  <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  {errorFor('startsAt') ?? errorFor('endsAt')}
                </p>
              ) : null}

              {datesValid && windowEnded ? (
                <p className="rounded-xl border border-rose-400/25 bg-rose-500/[0.08] px-3.5 py-3 text-sm leading-relaxed text-rose-100">
                  This window has already ended. Pick an end date in the future to schedule or
                  publish it.
                </p>
              ) : null}

              {datesValid && windowInFuture && !schedulingEnabled ? (
                <p className="rounded-xl border border-amber-300/20 bg-amber-400/[0.07] px-3.5 py-3 text-sm leading-relaxed text-amber-100">
                  Scheduling is in dark launch for this workspace. Save this campaign as a draft, or
                  move the start time to now to publish it immediately.
                </p>
              ) : null}

              {datesValid && windowInFuture && schedulingEnabled ? (
                <p className="rounded-xl border border-amber-300/20 bg-amber-400/[0.07] px-3.5 py-3 text-sm leading-relaxed text-amber-100">
                  Starts {formatCountdown(payload.startsAt, nowMs)}. It will go live automatically
                  on its start date.
                </p>
              ) : null}

              {datesValid && windowContainsNow ? (
                <p className="rounded-xl border border-emerald-300/20 bg-emerald-400/[0.07] px-3.5 py-3 text-sm leading-relaxed text-emerald-100">
                  This window includes right now. You can publish it immediately and it will appear
                  on your storefront.
                </p>
              ) : null}

              {/* Review */}
              <div className="rounded-2xl border border-line bg-white/[0.02] p-5">
                <h3 className="text-sm font-semibold text-ink">Review</h3>
                <dl className="mt-4 space-y-3 text-sm">
                  <div className="flex items-start justify-between gap-4">
                    <dt className="text-faint">Campaign</dt>
                    <dd className="text-right font-medium text-ink">
                      {form.title.trim() || <span className="text-faint">Untitled campaign</span>}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <dt className="text-faint">Category</dt>
                    <dd>{categoryInfo ? <CategoryChip category={categoryInfo} /> : '—'}</dd>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <dt className="text-faint">Offer</dt>
                    <dd>
                      <DiscountChip
                        type={form.discountType}
                        value={Number.isFinite(payload.discountValue) ? payload.discountValue : 0}
                      />
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <dt className="text-faint">Window</dt>
                    <dd className="text-right font-medium text-ink">
                      {datesValid ? (
                        <>
                          <span className="block">
                            {formatDateRange(payload.startsAt, payload.endsAt)}
                          </span>
                          <span className="mt-0.5 block text-xs font-normal text-faint">
                            {durationDays(payload.startsAt, payload.endsAt)} days
                          </span>
                        </>
                      ) : (
                        <span className="text-faint">Pick valid dates</span>
                      )}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          ) : null}

          {/* Footer actions */}
          <div className="mt-8 flex flex-col-reverse gap-3 border-t border-line/70 pt-6 sm:flex-row sm:items-center sm:justify-between">
            <div>
              {step > 1 ? (
                <Button variant="ghost" onClick={goBack} disabled={submitting !== null}>
                  <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                  Back
                </Button>
              ) : (
                <Link
                  href={
                    mode === 'edit' && campaign
                      ? `/campaigns/detail?id=${campaign.id}`
                      : '/campaigns'
                  }
                  className={buttonStyles('ghost', 'md')}
                >
                  Cancel
                </Link>
              )}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              {step < 3 ? (
                <Button onClick={goNext}>
                  Continue
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Button>
              ) : mode === 'edit' ? (
                <Button onClick={() => void submitEdit()} loading={submitting === 'save'}>
                  <Save aria-hidden="true" className="h-4 w-4" />
                  Save changes
                </Button>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    onClick={() => void submitCreate('draft')}
                    loading={submitting === 'draft'}
                    disabled={submitting !== null && submitting !== 'draft'}
                  >
                    {primaryIntent === null ? (
                      <Save aria-hidden="true" className="h-4 w-4" />
                    ) : null}
                    {primaryIntent === null ? 'Save as draft' : 'Save draft'}
                  </Button>
                  {primaryIntent ? (
                    <Button
                      onClick={() => void submitCreate(primaryIntent)}
                      loading={submitting === primaryIntent}
                      disabled={submitting !== null && submitting !== primaryIntent}
                    >
                      {primaryIntent === 'publish' ? (
                        <Megaphone aria-hidden="true" className="h-4 w-4" />
                      ) : (
                        <CalendarClock aria-hidden="true" className="h-4 w-4" />
                      )}
                      {primaryLabel}
                    </Button>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </section>

        {/* Shopper preview */}
        <aside className="glass-card rounded-3xl p-5 xl:sticky xl:top-24">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Shopper preview</h2>
            <span className="rounded-full border border-line px-2 py-0.5 text-[0.65rem] font-medium uppercase tracking-wider text-faint">
              Live preview
            </span>
          </div>
          <div className="mt-4 overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-white/[0.06] to-transparent">
            <div className="relative p-5">
              <div
                className="absolute -right-10 -top-12 h-32 w-32 rounded-full blur-2xl"
                style={{ backgroundColor: `${categoryInfo?.accent ?? '#8b7bff'}40` }}
                aria-hidden="true"
              />
              <span className="relative inline-flex items-center rounded-full bg-white px-3 py-1 font-mono text-xs font-bold tracking-wide text-[#0b0b13]">
                {previewValue} OFF
              </span>
              <p className="relative mt-4 text-xs font-medium uppercase tracking-wider text-muted">
                {categoryInfo?.label ?? 'Category'}
              </p>
              <p className="relative mt-1 text-lg font-semibold leading-snug text-white">
                {previewTitle}
              </p>
              <p className="relative mt-2 text-sm leading-relaxed text-slate-300">
                {form.description.trim() || 'Your campaign notes will appear here for shoppers.'}
              </p>
              <div className="relative mt-4 border-t border-white/10 pt-3 text-xs text-slate-400">
                {datesValid
                  ? `Ends ${formatDateRange(payload.startsAt, payload.endsAt).split('–')[1]?.trim()}`
                  : 'Dates pending'}
              </div>
            </div>
          </div>
          <div className="mt-4 space-y-2 text-xs leading-relaxed text-faint">
            <p>
              <span className="text-muted">Offer:</span> {previewDiscount}
            </p>
            <p>
              <span className="text-muted">Window:</span>{' '}
              {datesValid
                ? formatDateRange(payload.startsAt, payload.endsAt)
                : 'Choose dates in step 3'}
            </p>
            <p>
              Only <span className="text-muted">live</span> campaigns appear on your customer
              storefront.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function validate(form: FormState): { errors: Record<string, string>; payload: Payload } {
  const payload = buildPayload(form);
  const result = campaignFieldsSchema.safeParse(payload);
  const errors: Record<string, string> = {};
  if (!result.success) {
    for (const issue of result.error.issues) {
      const key = String(issue.path[0] ?? '');
      if (key && !errors[key]) errors[key] = issue.message;
    }
  }

  if (!form.startsAt) errors.startsAt = 'Choose a start date and time';
  if (!form.endsAt) errors.endsAt = 'Choose an end date and time';

  if (form.discountType === 'fixed') {
    const numeric = Number(form.discountValueInput);
    if (
      form.discountValueInput.trim() !== '' &&
      Number.isFinite(numeric) &&
      Math.abs(numeric * 100 - Math.round(numeric * 100)) > 1e-6 &&
      !errors.discountValue
    ) {
      errors.discountValue = 'Enter an amount with at most two decimals';
    }
  }

  return { errors, payload };
}
