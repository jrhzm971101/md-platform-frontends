// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthHttp } from './http';
import { readStoredRefreshToken, readStoredToken, writeStoredTokens } from './session';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('shared authenticated HTTP client', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('attaches token and custom headers through one transport', async () => {
    writeStoredTokens('access-1', 'refresh-1');
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const client = createAuthHttp({
      apiBase: '/agent-platform',
      headers: () => ({ 'X-Operator': 'admin' }),
    });

    await expect(client.apiJson('/api/agents')).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/agent-platform/api/agents');
    const headers = init.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer access-1');
    expect(headers.get('X-Operator')).toBe('admin');
  });

  it('renews once for concurrent 401 responses and replays with the new token', async () => {
    writeStoredTokens('expired', 'refresh-1');
    const calls: Array<{ url: string; auth: string | null }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, auth: headers.get('Authorization') });
      if (url.endsWith('/api/auth/refresh')) {
        return jsonResponse({ code: 0, data: { token: 'fresh', refreshToken: 'refresh-2' } });
      }
      return headers.get('Authorization') === 'Bearer fresh'
        ? jsonResponse({ value: 'ok' })
        : jsonResponse({ error: 'expired' }, 401);
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = createAuthHttp({ iamBase: 'https://iam.example' });

    const [first, second] = await Promise.all([
      client.apiJson<{ value: string }>('/api/first'),
      client.apiJson<{ value: string }>('/api/second'),
    ]);

    expect(first.value).toBe('ok');
    expect(second.value).toBe('ok');
    expect(calls.filter((call) => call.url.endsWith('/api/auth/refresh'))).toHaveLength(1);
    expect(readStoredToken()).toBe('fresh');
    expect(readStoredRefreshToken()).toBe('refresh-2');
  });

  it('returns the original response to raw consumers on failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse({ error: 'not found' }, 404),
    ));
    const client = createAuthHttp({ rawResponses: true });
    const response = await client.apiResponse('/api/missing');
    expect(response.status).toBe(404);
  });
});
