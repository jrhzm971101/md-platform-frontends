import {
  buildUrl,
  createPath,
} from './url';
import {
  clearStoredSession,
  readStoredRefreshToken,
  readStoredToken,
  redirectToPortalLogin,
  writeStoredTokens,
} from './session';

export class ApiError extends Error {
  readonly status: number;
  readonly code: number;
  readonly detail: unknown;

  constructor(message: string, status: number, detail: unknown = null, code = status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

interface AuthHttpOptions {
  apiBase?: string;
  iamBase?: string;
  authDisabled?: boolean;
  portalUrl?: string;
  unwrapEnvelope?: boolean;
  noRenewPaths?: string[];
  getToken?: () => string;
  getRefreshToken?: () => string;
  headers?: () => Record<string, string>;
  onTokensUpdated?: (access: string, refresh: string) => void;
  onSessionCleared?: () => void;
  rawResponses?: boolean;
}

interface RenewResponse {
  code?: number;
  data?: { token?: string; refreshToken?: string };
}

export function createAuthHttp(options: AuthHttpOptions = {}) {
  const apiBase = (options.apiBase ?? '').trim().replace(/\/+$/, '');
  const iamBase = (options.iamBase ?? '').trim().replace(/\/+$/, '');
  const getToken = options.getToken ?? readStoredToken;
  const getRefreshToken = options.getRefreshToken ?? readStoredRefreshToken;
  const disabled = options.authDisabled === true;
  const noRenew = new Set(options.noRenewPaths ?? []);
  const clear = options.onSessionCleared ?? clearStoredSession;
  const update = options.onTokensUpdated ?? writeStoredTokens;

  function authHeaders(): Record<string, string> {
    const token = disabled ? '' : getToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  function redirect(): void {
    redirectToPortalLogin(options.portalUrl ?? '', disabled, clear);
  }

  let renewing: Promise<string | null> | null = null;

  function renewSession(): Promise<string | null> {
    if (!renewing) {
      renewing = renew().finally(() => {
        renewing = null;
      });
    }
    return renewing;
  }

  async function renew(): Promise<string | null> {
    const current = getRefreshToken();
    if (!current) return null;
    let response: Response;
    try {
      response = await fetch(`${iamBase}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: current }),
      });
    } catch {
      return null;
    }
    if (!response.ok) {
      clear();
      return null;
    }
    let body: RenewResponse | null = null;
    try {
      body = await response.json() as RenewResponse;
    } catch {
      // Treated below as an invalid refresh response.
    }
    if (!body || body.code !== 0 || !body.data?.token) {
      clear();
      return null;
    }
    update(body.data.token, body.data.refreshToken || current);
    return body.data.token;
  }

  async function apiResponse(path: string, init?: RequestInit): Promise<Response> {
    return responseOnce(path, init, true);
  }

  async function responseOnce(
    path: string,
    init: RequestInit | undefined,
    allowRenew: boolean,
  ): Promise<Response> {
    const headers = new Headers(init?.headers);
    Object.entries(options.headers?.() ?? {}).forEach(([key, value]) => headers.set(key, value));
    Object.entries(authHeaders()).forEach(([key, value]) => headers.set(key, value));
    const form = typeof FormData !== 'undefined' && init?.body instanceof FormData;
    if (init?.body !== undefined && !form && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const response = await fetch(createPath(apiBase, path), { ...init, headers });
    if (response.status === 401 && allowRenew && !noRenew.has(path)) {
      const renewed = await renewSession();
      if (renewed) return responseOnce(path, init, false);
    }
    if (!response.ok) {
      if (options.rawResponses) return response;
      if (response.status === 401 && !noRenew.has(path)) redirect();
      const failure = await readApiFailure(response);
      throw new ApiError(failure.message, response.status, failure.detail, response.status);
    }
    return response;
  }

  async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await apiResponse(path, init);
    if (!options.unwrapEnvelope) return await response.json() as T;
    const text = await response.text();
    if (!text) throw new ApiError('服务返回了空响应', response.status);
    let body: { code: number; msg?: string; data: T };
    try {
      body = JSON.parse(text) as { code: number; msg?: string; data: T };
    } catch {
      throw new ApiError('响应不是合法 JSON', response.status);
    }
    if (body.code !== 0) {
      throw new ApiError(body.msg || `请求失败 (code=${body.code})`, response.status, body, body.code);
    }
    return body.data;
  }

  return {
    API_BASE: apiBase,
    buildUrl,
    apiResponse,
    apiJson,
    authHeaders,
    readApiError,
    renewSession,
    redirectToLogin: redirect,
  };
}

async function readApiFailure(response: Response): Promise<{ message: string; detail: unknown }> {
  const text = await response.text().catch(() => '');
  const parsed = parseBody(text);
  if (parsed && typeof parsed === 'object') {
    const body = parsed as { error?: unknown; message?: unknown; msg?: unknown };
    const message = [body.error, body.message, body.msg]
      .find((value): value is string => typeof value === 'string' && Boolean(value));
    return { message: message ?? statusFallback(response.status), detail: body };
  }
  if (typeof parsed === 'string' && parsed) return { message: parsed, detail: null };
  return { message: statusFallback(response.status), detail: null };
}

function parseBody(text: string): unknown {
  const raw = text.trim();
  if (!raw) return null;
  const candidates = raw.startsWith('data:')
    ? [
        raw.split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n')
          .trim(),
        raw,
      ]
    : [raw];
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      if (candidate === raw && candidate.length < 400) return candidate;
    }
  }
  return null;
}

function statusFallback(status: number): string {
  if (status === 401) return '未登录或登录已过期，请重新登录';
  if (status === 403) return '无权限执行该操作';
  return `请求失败 (${status})`;
}

export async function readApiError(response: Response): Promise<string> {
  return (await readApiFailure(response)).message;
}
