import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROBLEM_TYPES } from '@mcp/shared';
import { apiFetch, ApiClientError, isAbortError } from './api';

function jsonResponse(status: number, body: unknown, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': contentType },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiFetch', () => {
  it('sends merchant, JSON and idempotency headers to the BFF proxy', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, { campaign: { id: 'c1' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await apiFetch<{ campaign: { id: string } }>('/api/v1/campaigns', {
      method: 'POST',
      merchantId: 'lumen',
      body: { title: 'Test' },
      idempotencyKey: 'key-12345678',
    });

    expect(result.campaign.id).toBe('c1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/backend/api/v1/campaigns');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ title: 'Test' }));
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Demo-Merchant']).toBe('lumen');
    expect(headers['Idempotency-Key']).toBe('key-12345678');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('turns RFC 9457 problem responses into ApiClientError', async () => {
    const problem = {
      type: PROBLEM_TYPES.overlapConflict,
      title: 'Campaign overlaps another campaign',
      status: 409,
      detail: 'Overlaps with Winter Audio Drop.',
      requestId: 'req-1',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(409, problem, 'application/problem+json')),
    );

    await expect(apiFetch('/api/v1/campaigns')).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 409,
      displayMessage: 'Overlaps with Winter Audio Drop.',
      problem,
    });
  });

  it('falls back to a generic problem when the error body is not a problem document', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('oops', { status: 500 })));

    try {
      await apiFetch('/api/v1/campaigns');
      expect.unreachable('expected apiFetch to reject');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiClientError);
      const clientError = error as ApiClientError;
      expect(clientError.status).toBe(500);
      expect(clientError.problem.title).toBe('Unexpected response');
    }
  });

  it('reports network failures with a helpful problem', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    try {
      await apiFetch('/api/v1/campaigns');
      expect.unreachable('expected apiFetch to reject');
    } catch (error) {
      const clientError = error as ApiClientError;
      expect(clientError.status).toBe(0);
      expect(clientError.problem.type).toBe(PROBLEM_TYPES.network);
      expect(clientError.displayMessage).toMatch(/could not reach/i);
    }
  });

  it('re-throws aborts untouched so callers can ignore them', async () => {
    const abortError = new DOMException('Aborted', 'AbortError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortError));

    await expect(apiFetch('/api/v1/campaigns')).rejects.toBe(abortError);
    expect(isAbortError(abortError)).toBe(true);
  });
});
