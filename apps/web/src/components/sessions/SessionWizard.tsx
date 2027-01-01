'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  CircleAlert,
  FilePenLine,
  Megaphone,
  Users,
  Save,
  Sparkles,
} from 'lucide-react';
import {
  sessionFieldsSchema,
  type Session,
  type SessionMutationResponse,
  type TrackId,
  type CreateSessionRequest,
  type CreateIntent,
  type ProblemDetails,
} from '@mcp/shared';
import { Button, buttonStyles } from '@/components/ui/Button';
import { CapacityChip, TrackChip } from '@/components/ui/Badge';
import { PageHeader, ProblemBanner } from '@/components/ui/States';
import { apiFetch, ApiClientError } from '@/lib/api';
import { cx } from '@/lib/cx';
import {
  durationDays,
  formatCountdown,
  formatDateRange,
  formatSeats,
  fromDatetimeLocalValue,
  localTimezoneLabel,
  toDatetimeLocalValue,
} from '@/lib/format';
import { useApp, useWorkspace } from '@/providers/AppProvider';
import { useToast } from '@/providers/ToastProvider';

type StepNumber = 1 | 2 | 3;

interface FormState {
  title: string;
  description: string;
  track: TrackId;
  capacityInput: string;
  startsAt: string;
  endsAt: string;
}

interface Payload {
  title: string;
  description: string;
  track: TrackId;
  capacity: number;
  startsAt: string;
  endsAt: string;
}

const STEP_FIELDS: Record<StepNumber, string[]> = {
  1: ['title', 'description', 'track'],
  2: ['capacity'],
  3: ['startsAt', 'endsAt'],
};

const STEPS: Array<{
  n: StepNumber;
  label: string;
  hint: string;
  icon: typeof FilePenLine;
}> = [
  { n: 1, label: 'Basics', hint: 'Name & track', icon: FilePenLine },
  { n: 2, label: 'Capacity', hint: 'Seat capacity', icon: Users },
  { n: 3, label: 'Schedule', hint: 'Dates & review', icon: CalendarClock },
];

const CAPACITY_PRESETS = [12, 20, 30, 50];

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

function initialCreateState(track: TrackId): FormState {
  return {
    title: '',
    description: '',
    track,
    capacityInput: '25',
    ...defaultWindow(),
  };
}

function initialEditState(session: Session): FormState {
  return {
    title: session.title,
    description: session.description ?? '',
    track: session.track,
    capacityInput: String(session.capacity),
    startsAt: toDatetimeLocalValue(session.startsAt),
    endsAt: toDatetimeLocalValue(session.endsAt),
  };
}

function buildPayload(form: FormState): Payload {
  const capacity = form.capacityInput.trim() === '' ? Number.NaN : Number(form.capacityInput);
  return {
    title: form.title,
    description: form.description,
    track: form.track,
    capacity,
    startsAt: fromDatetimeLocalValue(form.startsAt),
    endsAt: fromDatetimeLocalValue(form.endsAt),
  };
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `session-${crypto.randomUUID()}`;
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface SessionWizardProps {
  mode: 'create' | 'edit';
  session?: Session;
}

export function SessionWizard({ mode, session }: SessionWizardProps) {
  const router = useRouter();
  const { workspaceId } = useApp();
  const workspaceContext = useWorkspace();
  const { toast } = useToast();

  const [step, setStep] = useState<StepNumber>(1);
  const [form, setForm] = useState<FormState>(() =>
    mode === 'edit' && session
      ? initialEditState(session)
      : initialCreateState(workspaceContext.tracks[0]?.id ?? 'data'),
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
        description: 'A few details need attention before this session can be saved.',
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
      const body: CreateSessionRequest = { ...payload, intent };
      const response = await apiFetch<SessionMutationResponse>('/api/v1/sessions', {
        method: 'POST',
        workspaceId,
        body,
        idempotencyKey: idempotencyRef.current.key,
      });
      const created = response.session;
      const successCopy: Record<CreateIntent, { title: string; description: string }> = {
        draft: {
          title: 'Draft saved',
          description: `“${created.title}” is ready whenever you want to launch it.`,
        },
        schedule: {
          title: 'Session scheduled',
          description: `“${created.title}” will go live automatically on its start date.`,
        },
        publish: {
          title: 'Session is live',
          description: `“${created.title}” is now visible on your schedule.`,
        },
      };
      toast({ variant: 'success', ...successCopy[intent] });
      router.push(`/sessions/detail?id=${created.id}`);
    } catch (caught) {
      handleSubmitError(caught);
    } finally {
      setSubmitting(null);
    }
  };

  const submitEdit = async () => {
    if (!session) return;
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
      const response = await apiFetch<SessionMutationResponse>(`/api/v1/sessions/${session.id}`, {
        method: 'PATCH',
        workspaceId,
        body: payload,
      });
      toast({
        variant: 'success',
        title: 'Draft updated',
        description: `“${response.session.title}” has your latest changes.`,
      });
      router.push(`/sessions/detail?id=${session.id}`);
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
      description: 'Something went wrong while saving the session. Please try again.',
    });
  };

  const nowMs = Date.now();
  const startsMs = payload.startsAt ? Date.parse(payload.startsAt) : Number.NaN;
  const endsMs = payload.endsAt ? Date.parse(payload.endsAt) : Number.NaN;
  const datesValid = !Number.isNaN(startsMs) && !Number.isNaN(endsMs) && endsMs > startsMs;
  const windowContainsNow = datesValid && startsMs <= nowMs && nowMs < endsMs;
  const windowInFuture = datesValid && startsMs > nowMs;
  const windowEnded = datesValid && endsMs <= nowMs;
  const schedulingEnabled = workspaceContext.features.scheduling;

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
      ? 'Schedule session'
      : 'Save as draft';

  const trackInfo = workspaceContext.tracks.find((item) => item.id === form.track);
  const previewTitle = form.title.trim() || 'Your session title';
  const previewSeats =
    Number.isFinite(payload.capacity) && payload.capacity > 0
      ? formatSeats(payload.capacity)
      : 'Set seats';
  const previewBadge =
    Number.isFinite(payload.capacity) && payload.capacity > 0
      ? `${payload.capacity} ${payload.capacity === 1 ? 'SEAT' : 'SEATS'}`
      : 'SEATS';

  return (
    <div className="space-y-6 animate-rise">
      <div>
        <Link
          href={mode === 'edit' && session ? `/sessions/detail?id=${session.id}` : '/sessions'}
          className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          {mode === 'edit' ? 'Back to session' : 'Back to sessions'}
        </Link>
      </div>

      <PageHeader
        eyebrow={mode === 'edit' ? 'Edit draft' : 'Session builder'}
        title={mode === 'edit' ? 'Edit draft session' : 'Create a new session'}
        description={
          mode === 'edit'
            ? 'Update the seat capacity, window or details. Changes only apply while the session is a draft.'
            : 'Three quick steps: describe the session, set the seat capacity, then pick when it runs.'
        }
      />

      {submitError ? <ProblemBanner problem={submitError} /> : null}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="glass-card rounded-3xl p-5 sm:p-7">
          {/* Stepper */}
          <ol className="mb-8 flex items-center gap-2 sm:gap-3" aria-label="Session steps">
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
                <label htmlFor="session-title" className="mb-2 block text-sm font-medium text-ink">
                  Session title
                </label>
                <input
                  id="session-title"
                  type="text"
                  value={form.title}
                  maxLength={80}
                  onChange={(event) => updateField('title', event.target.value)}
                  onBlur={() => markTouched('title')}
                  placeholder="e.g. Winter Audio Drop"
                  aria-invalid={errorFor('title') ? 'true' : undefined}
                  aria-describedby={
                    errorFor('title') ? 'session-title-error' : 'session-title-hint'
                  }
                  className="field"
                />
                <div className="mt-1.5 flex items-start justify-between gap-4">
                  {errorFor('title') ? (
                    <p id="session-title-error" className="text-xs text-rose-300">
                      {errorFor('title')}
                    </p>
                  ) : (
                    <p id="session-title-hint" className="text-xs text-faint">
                      Attendees see this name on the public schedule and session cards.
                    </p>
                  )}
                  <span className="shrink-0 font-mono text-xs text-faint">
                    {form.title.length}/80
                  </span>
                </div>
              </div>

              <div>
                <span className="mb-2 block text-sm font-medium text-ink">Track</span>
                <div
                  role="radiogroup"
                  aria-label="Session track"
                  className="grid gap-3 sm:grid-cols-2"
                >
                  {workspaceContext.tracks.map((track) => {
                    const selected = form.track === track.id;
                    return (
                      <button
                        key={track.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => updateField('track', track.id)}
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
                            backgroundColor: `${track.accent}26`,
                            color: track.accent,
                          }}
                          aria-hidden="true"
                        >
                          {track.label.slice(0, 2).toUpperCase()}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-ink">
                            {track.label}
                          </span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                            {track.description}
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
                  Only tracks enabled for your workspace are available here.
                </p>
              </div>

              <div>
                <label
                  htmlFor="session-description"
                  className="mb-2 block text-sm font-medium text-ink"
                >
                  Description <span className="font-normal text-faint">(optional)</span>
                </label>
                <textarea
                  id="session-description"
                  value={form.description}
                  maxLength={280}
                  rows={3}
                  onChange={(event) => updateField('description', event.target.value)}
                  onBlur={() => markTouched('description')}
                  placeholder="What is this session about? Attendees see this copy under the title."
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

          {/* Step 2 - Capacity */}
          {step === 2 ? (
            <div className="space-y-6 animate-fade">
              <div>
                <label htmlFor="capacity" className="mb-2 block text-sm font-medium text-ink">
                  Seat capacity
                </label>
                <div className="relative max-w-xs">
                  <input
                    id="capacity"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={500}
                    step={1}
                    value={form.capacityInput}
                    onChange={(event) => updateField('capacityInput', event.target.value)}
                    onBlur={() => markTouched('capacity')}
                    aria-invalid={errorFor('capacity') ? 'true' : undefined}
                    aria-describedby={errorFor('capacity') ? 'capacity-error' : 'capacity-hint'}
                    className="field pr-16 font-mono text-lg"
                  />
                  <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-muted">
                    seats
                  </span>
                </div>
                {errorFor('capacity') ? (
                  <p id="capacity-error" className="mt-1.5 text-xs text-rose-300">
                    {errorFor('capacity')}
                  </p>
                ) : (
                  <p id="capacity-hint" className="mt-1.5 text-xs text-faint">
                    Whole number from 1 to 500 seats. You can adjust it while the session is a
                    draft.
                  </p>
                )}
              </div>

              <div>
                <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-faint">
                  Quick presets
                </span>
                <div className="flex flex-wrap gap-2">
                  {CAPACITY_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => updateField('capacityInput', String(preset))}
                      className={cx(
                        'rounded-full border px-3.5 py-1.5 text-sm font-medium transition-all duration-200',
                        form.capacityInput === String(preset)
                          ? 'border-accent/50 bg-accent/15 text-white'
                          : 'border-line bg-white/[0.02] text-muted hover:border-line-strong hover:text-ink',
                      )}
                    >
                      {preset} seats
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-accent/20 bg-accent/[0.07] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#b9b0ff]">
                  <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                  What attendees will see
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <span className="font-mono text-2xl font-semibold text-white">
                    {previewSeats}
                  </span>
                  {trackInfo ? (
                    <span className="text-sm text-muted">· {trackInfo.label}</span>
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
                Times use your local timezone ({localTimezoneLabel()}). Sessions can run for up to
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
                  Scheduling is in dark launch for this workspace. Save this session as a draft, or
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
                  on your schedule.
                </p>
              ) : null}

              {/* Review */}
              <div className="rounded-2xl border border-line bg-white/[0.02] p-5">
                <h3 className="text-sm font-semibold text-ink">Review</h3>
                <dl className="mt-4 space-y-3 text-sm">
                  <div className="flex items-start justify-between gap-4">
                    <dt className="text-faint">Session</dt>
                    <dd className="text-right font-medium text-ink">
                      {form.title.trim() || <span className="text-faint">Untitled session</span>}
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <dt className="text-faint">Track</dt>
                    <dd>{trackInfo ? <TrackChip track={trackInfo} /> : '—'}</dd>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <dt className="text-faint">Capacity</dt>
                    <dd>
                      <CapacityChip
                        capacity={Number.isFinite(payload.capacity) ? payload.capacity : 0}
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
                    mode === 'edit' && session ? `/sessions/detail?id=${session.id}` : '/sessions'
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

        {/* Attendee preview */}
        <aside className="glass-card rounded-3xl p-5 xl:sticky xl:top-24">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Attendee preview</h2>
            <span className="rounded-full border border-line px-2 py-0.5 text-[0.65rem] font-medium uppercase tracking-wider text-faint">
              Live preview
            </span>
          </div>
          <div className="mt-4 overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-white/[0.06] to-transparent">
            <div className="relative p-5">
              <div
                className="absolute -right-10 -top-12 h-32 w-32 rounded-full blur-2xl"
                style={{ backgroundColor: `${trackInfo?.accent ?? '#8b7bff'}40` }}
                aria-hidden="true"
              />
              <span className="relative inline-flex items-center rounded-full bg-white px-3 py-1 font-mono text-xs font-bold tracking-wide text-[#0b0b13]">
                {previewBadge}
              </span>
              <p className="relative mt-4 text-xs font-medium uppercase tracking-wider text-muted">
                {trackInfo?.label ?? 'Track'}
              </p>
              <p className="relative mt-1 text-lg font-semibold leading-snug text-white">
                {previewTitle}
              </p>
              <p className="relative mt-2 text-sm leading-relaxed text-slate-300">
                {form.description.trim() || 'Your session notes will appear here for attendees.'}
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
              <span className="text-muted">Capacity:</span> {previewSeats}
            </p>
            <p>
              <span className="text-muted">Window:</span>{' '}
              {datesValid
                ? formatDateRange(payload.startsAt, payload.endsAt)
                : 'Choose dates in step 3'}
            </p>
            <p>
              Only <span className="text-muted">live</span> sessions appear on your public schedule.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function validate(form: FormState): { errors: Record<string, string>; payload: Payload } {
  const payload = buildPayload(form);
  const result = sessionFieldsSchema.safeParse(payload);
  const errors: Record<string, string> = {};
  if (!result.success) {
    for (const issue of result.error.issues) {
      const key = String(issue.path[0] ?? '');
      if (key && !errors[key]) errors[key] = issue.message;
    }
  }

  if (!form.startsAt) errors.startsAt = 'Choose a start date and time';
  if (!form.endsAt) errors.endsAt = 'Choose an end date and time';

  return { errors, payload };
}
