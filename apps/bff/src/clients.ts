import { PROBLEM_TYPES } from '@mcp/shared';
import { ApiProblem, isProblemDetails, problem } from './errors';

export type FetchLike = typeof fetch;

export interface CallContext {
  requestId: string;
  actor: string;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

async function requestJson<T>(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ data: T; response: Response }> {
  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw problem(
      502,
      PROBLEM_TYPES.upstreamUnavailable,
      'Upstream service unavailable',
      'A required service did not respond in time. Please try again in a moment.',
    );
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    if (isProblemDetails(payload)) throw new ApiProblem(payload);
    throw problem(
      502,
      PROBLEM_TYPES.upstreamUnavailable,
      'Upstream service error',
      `A required service responded with status ${response.status}.`,
    );
  }

  return { data: payload as T, response };
}

export interface ListQuery {
  status?: string;
  track?: string;
  q?: string;
  cursor?: string;
  limit: number;
}

export class DomainApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  private url(path: string, query?: Record<string, string | undefined>): string {
    const target = new URL(`${this.baseUrl}${path}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== '') target.searchParams.set(key, value);
      }
    }
    return target.toString();
  }

  private headers(
    workspaceId: string,
    context: CallContext,
    idempotencyKey?: string,
  ): Record<string, string> {
    return {
      ...JSON_HEADERS,
      'x-workspace-id': workspaceId,
      'x-actor': context.actor,
      'x-request-id': context.requestId,
      ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
    };
  }

  async list<T>(
    workspaceId: string,
    query: ListQuery,
    context: CallContext,
    timeoutMs = 5_000,
  ): Promise<T> {
    const { data } = await requestJson<T>(
      this.fetchImpl,
      this.url('/api/v1/sessions', { ...query, limit: String(query.limit) }),
      { method: 'GET', headers: this.headers(workspaceId, context) },
      timeoutMs,
    );
    return data;
  }

  async summary<T>(workspaceId: string, context: CallContext, timeoutMs = 5_000): Promise<T> {
    const { data } = await requestJson<T>(
      this.fetchImpl,
      this.url('/api/v1/sessions/summary'),
      { method: 'GET', headers: this.headers(workspaceId, context) },
      timeoutMs,
    );
    return data;
  }

  async detail<T>(
    workspaceId: string,
    id: string,
    context: CallContext,
    timeoutMs = 5_000,
  ): Promise<T> {
    const { data } = await requestJson<T>(
      this.fetchImpl,
      this.url(`/api/v1/sessions/${encodeURIComponent(id)}`),
      { method: 'GET', headers: this.headers(workspaceId, context) },
      timeoutMs,
    );
    return data;
  }

  async create<T>(
    workspaceId: string,
    body: unknown,
    context: CallContext,
    idempotencyKey?: string,
    timeoutMs = 5_000,
  ): Promise<{ data: T; replayed: boolean }> {
    const { data, response } = await requestJson<T>(
      this.fetchImpl,
      this.url('/api/v1/sessions'),
      {
        method: 'POST',
        headers: this.headers(workspaceId, context, idempotencyKey),
        body: JSON.stringify(body),
      },
      timeoutMs,
    );
    return { data, replayed: response.headers.get('idempotency-replayed') === 'true' };
  }

  async patch<T>(
    workspaceId: string,
    id: string,
    body: unknown,
    context: CallContext,
    timeoutMs = 5_000,
  ): Promise<T> {
    const { data } = await requestJson<T>(
      this.fetchImpl,
      this.url(`/api/v1/sessions/${encodeURIComponent(id)}`),
      {
        method: 'PATCH',
        headers: this.headers(workspaceId, context),
        body: JSON.stringify(body),
      },
      timeoutMs,
    );
    return data;
  }

  async action<T>(
    workspaceId: string,
    id: string,
    action: string,
    context: CallContext,
    timeoutMs = 5_000,
  ): Promise<T> {
    const { data } = await requestJson<T>(
      this.fetchImpl,
      this.url(`/api/v1/sessions/${encodeURIComponent(id)}/actions`),
      {
        method: 'POST',
        headers: this.headers(workspaceId, context),
        body: JSON.stringify({ action }),
      },
      timeoutMs,
    );
    return data;
  }
}

export interface CatalogWorkspacePayload {
  id: string;
  name: string;
  tagline: string;
  initials: string;
  accent: string;
  operator: { name: string; role: string };
  tracks: string[];
  trackDetails: Array<{ id: string; label: string; description: string; accent: string }>;
}

export class CatalogClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async getWorkspaces(
    timeoutMs = 1_500,
  ): Promise<
    Array<{ id: string; name: string; tagline: string; initials: string; accent: string }>
  > {
    const { data } = await requestJson<{
      workspaces: Array<{
        id: string;
        name: string;
        tagline: string;
        initials: string;
        accent: string;
      }>;
    }>(this.fetchImpl, `${this.baseUrl}/catalog/workspaces`, { method: 'GET' }, timeoutMs);
    if (!data || !Array.isArray(data.workspaces)) {
      throw problem(
        502,
        PROBLEM_TYPES.upstreamUnavailable,
        'Catalog service returned an invalid response',
        'The catalog service responded with an unexpected payload.',
      );
    }
    return data.workspaces;
  }

  async getWorkspace(workspaceId: string, timeoutMs = 1_500): Promise<CatalogWorkspacePayload> {
    const { data } = await requestJson<{ workspace: CatalogWorkspacePayload }>(
      this.fetchImpl,
      `${this.baseUrl}/catalog/workspaces/${encodeURIComponent(workspaceId)}`,
      { method: 'GET' },
      timeoutMs,
    );
    if (!data || !data.workspace || !Array.isArray(data.workspace.trackDetails)) {
      throw problem(
        502,
        PROBLEM_TYPES.upstreamUnavailable,
        'Catalog service returned an invalid response',
        'The catalog service responded with an unexpected payload.',
      );
    }
    return data.workspace;
  }
}
