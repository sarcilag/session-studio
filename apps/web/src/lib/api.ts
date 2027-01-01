import { PROBLEM_TYPES, type ProblemDetails } from '@mcp/shared';

const API_BASE = '/backend';

export class ApiClientError extends Error {
  constructor(readonly problem: ProblemDetails) {
    super(problem.detail);
    this.name = 'ApiClientError';
  }

  get status(): number {
    return this.problem.status;
  }

  /** Human-friendly message with a stable fallback if the detail is empty. */
  get displayMessage(): string {
    return this.problem.detail || this.problem.title || 'Something went wrong. Please try again.';
  }
}

function isProblemDetails(value: unknown): value is ProblemDetails {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.type === 'string' &&
    typeof candidate.title === 'string' &&
    typeof candidate.detail === 'string' &&
    typeof candidate.status === 'number'
  );
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  workspaceId?: string | null;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export async function apiFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.workspaceId) headers['X-Demo-Workspace'] = options.workspaceId;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiClientError({
      type: PROBLEM_TYPES.network,
      title: 'Network error',
      status: 0,
      detail:
        'We could not reach the Session Studio services. Make sure the API, BFF and catalog processes are running.',
    });
  }

  let payload: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (isProblemDetails(payload)) throw new ApiClientError(payload);
    throw new ApiClientError({
      type: PROBLEM_TYPES.internal,
      title: 'Unexpected response',
      status: response.status,
      detail: `The server responded with status ${response.status}. Please try again.`,
    });
  }

  return payload as T;
}

export { isProblemDetails };
