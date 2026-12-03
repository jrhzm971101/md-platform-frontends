/*
 * 传输层的 401 自救逻辑：本轮改造里最容易出错、又最难用手测覆盖的一处 ——
 * 要造出"访问票过期、刷新票还活着"的现场，靠手点页面点不出来。
 * 所以用假 fetch 把每条分支都钉死。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, refreshToken, setSession, token } from '@/lib/session';
import type { PortalUser } from './types';
import { ApiError, apiJson } from './http';

const REFRESH_PATH = '/api/auth/refresh';

const USER: PortalUser = {
  userId: '1',
  username: 'admin',
  role: 'SUPER_ADMIN',
  platforms: ['data'],
};

interface Call {
  url: string;
  auth: string | null;
}

function ok<T>(data: T): Response {
  return new Response(JSON.stringify({ code: 0, msg: '成功', data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** 装一个假 fetch，并把每次请求的 URL 与 Authorization 记下来供断言。 */
function stubFetch(handler: (url: string, auth: string | null) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get('Authorization');
    calls.push({ url, auth });
    return handler(url, auth);
  });
  return calls;
}

beforeEach(() => {
  clearSession();
  localStorage.clear();
  setSession('old-token', 'r-1', USER);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('401 自救', () => {
  it('换票成功：换一张再原样重放一次，调用方拿到的是正常结果', async () => {
    const calls = stubFetch((url, auth) => {
      if (url === REFRESH_PATH) return ok({ token: 'new-token', refreshToken: 'r-2', expiresIn: 1800 });
      if (auth === 'Bearer old-token') return new Response('', { status: 401 });
      return ok({ hello: 'world' });
    });

    const data = await apiJson<{ hello: string }>('/api/me');

    expect(data).toEqual({ hello: 'world' });
    expect(calls.map((call) => call.url)).toEqual(['/api/me', REFRESH_PATH, '/api/me']);
    expect(calls[2].auth).toBe('Bearer new-token');
    expect(token.value).toBe('new-token');
    expect(refreshToken.value).toBe('r-2');
  });

  it('并发 401 只换一次票 —— 刷新票一次一换，换两次会把自己踢下线', async () => {
    const calls = stubFetch((url, auth) => {
      if (url === REFRESH_PATH) return ok({ token: 'new-token', refreshToken: 'r-2', expiresIn: 1800 });
      if (auth === 'Bearer old-token') return new Response('', { status: 401 });
      return ok({});
    });

    await Promise.all([apiJson('/api/a'), apiJson('/api/b'), apiJson('/api/c')]);

    expect(calls.filter((call) => call.url === REFRESH_PATH)).toHaveLength(1);
  });

  it('刷新票也失效：清掉会话并抛 401，不能装作还在登录', async () => {
    stubFetch(() => new Response('', { status: 401 }));

    await expect(apiJson('/api/me')).rejects.toBeInstanceOf(ApiError);
    expect(token.value).toBe('');
    expect(refreshToken.value).toBe('');
  });

  it('换票时网络断了：保留会话（网络抖动不等于票废了），把 401 抛给调用方', async () => {
    let firstCall = true;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      if (String(input) === REFRESH_PATH) throw new TypeError('network down');
      if (firstCall) {
        firstCall = false;
        return new Response('', { status: 401 });
      }
      return ok({});
    });

    await expect(apiJson('/api/me')).rejects.toBeInstanceOf(ApiError);
    expect(token.value).toBe('old-token');
  });

  it('登录接口的 401 不触发换票：它手上没有上一张票', async () => {
    const calls = stubFetch(() => new Response('', { status: 401 }));

    await expect(apiJson('/api/auth/login', { method: 'POST' })).rejects.toBeInstanceOf(ApiError);
    expect(calls.map((call) => call.url)).toEqual(['/api/auth/login']);
  });

  it('只重放一次：重放回来还是 401，就把错误抛出去，不再换票', async () => {
    const calls = stubFetch((url) =>
      url === REFRESH_PATH ? ok({ token: 'new-token', refreshToken: 'r-2', expiresIn: 1800 }) : new Response('', { status: 401 }),
    );

    await expect(apiJson('/api/me')).rejects.toBeInstanceOf(ApiError);
    expect(calls.map((call) => call.url)).toEqual(['/api/me', REFRESH_PATH, '/api/me']);
  });
});
