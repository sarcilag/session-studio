/**
 * RFC 9457 "Problem Details" type URIs. Each URI resolves (via fragment) to a
 * documented error in docs/api.md, so clients can branch on a stable `type`.
 */
const DOC_BASE = 'https://github.com/sarcilag/merchant-campaign-portal/blob/main/docs/api.md';

export const PROBLEM_TYPES = {
  validation: `${DOC_BASE}#validation-error`,
  badRequest: `${DOC_BASE}#bad-request`,
  notFound: `${DOC_BASE}#not-found`,
  stateConflict: `${DOC_BASE}#state-conflict`,
  overlapConflict: `${DOC_BASE}#overlap-conflict`,
  idempotencyConflict: `${DOC_BASE}#idempotency-conflict`,
  featureDisabled: `${DOC_BASE}#feature-disabled`,
  upstreamUnavailable: `${DOC_BASE}#upstream-unavailable`,
  internal: `${DOC_BASE}#internal-error`,
  network: `${DOC_BASE}#network-error`,
} as const;

export type ProblemType = (typeof PROBLEM_TYPES)[keyof typeof PROBLEM_TYPES];
