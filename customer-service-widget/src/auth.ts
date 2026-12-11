const TOKEN_KEY = 'md.token';
const REFRESH_KEY = 'md.refresh';
const USER_KEY = 'md.user';
const CUSTOMER_SERVICE_PREFIX = 'md.customer-service-widget:v1:';

export const AUTH_DISABLED = import.meta.env.VITE_AUTH_DISABLED === 'true';
const IAM_BASE = String(import.meta.env.VITE_IAM_BASE ?? '');

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readToken(): string {
  try {
    return storage()?.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

function readRefresh(): string {
  try {
    return storage()?.getItem(REFRESH_KEY) ?? '';
  } catch {
    return '';
  }
}

function readJwtUsername(): string {
  try {
    const part = readToken().split('.')[1];
    if (!part) return '';
    const normalized = part.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(normalized), (char) => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as {
      preferred_username?: unknown;
    };
    return typeof payload.preferred_username === 'string'
      ? payload.preferred_username.trim()
      : '';
  } catch {
    return '';
  }
}

export function currentUsername(): string {
  try {
    const raw = storage()?.getItem(USER_KEY);
    if (raw) {
      const user = JSON.parse(raw) as { username?: unknown };
      if (typeof user.username === 'string' && user.username.trim()) {
        return user.username.trim();
      }
    }
  } catch {
    // Ignore malformed snapshots and fall back to the JWT.
  }
  return readJwtUsername();
}

export function hasSession(): boolean {
  return AUTH_DISABLED || Boolean(readToken());
}

export function authHeaders(): Record<string, string> {
  const token = AUTH_DISABLED ? '' : readToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const user = currentUsername();
  if (user) headers['X-Operator'] = user;
  return headers;
}

function writeTokens(access: string, refresh: string): void {
  try {
    storage()?.setItem(TOKEN_KEY, access);
    storage()?.setItem(REFRESH_KEY, refresh);
  } catch {
    // In-memory operation still follows while storage is unavailable.
  }
}

export function clearCustomerServiceHistory(): void {
  const clearFrom = (store: Storage) => {
    const keys: string[] = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key?.startsWith(CUSTOMER_SERVICE_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => store.removeItem(key));
  };

  try {
    clearFrom(window.sessionStorage);
  } catch {
    // Storage may be blocked in private mode.
  }
  try {
    // v1 开发阶段曾写入 localStorage，退出时一并删除，避免旧记录继续留存。
    clearFrom(window.localStorage);
  } catch {
    // Storage may be blocked in private mode.
  }
}

function clearSession(): void {
  try {
    storage()?.removeItem(TOKEN_KEY);
    storage()?.removeItem(REFRESH_KEY);
    storage()?.removeItem(USER_KEY);
  } catch {
    // Ignore unavailable storage.
  }
  clearCustomerServiceHistory();
}

export function portalLoginUrl(currentHref: string, portalBase = '/'): string {
  const current = new URL(currentHref);
  const base = new URL(portalBase || '/', current.origin);
  const baseHref = base.href.endsWith('/') ? base.href : `${base.href}/`;
  const login = new URL('login', baseHref);
  if (current.pathname !== login.pathname) {
    login.searchParams.set(
      'redirect',
      `${current.pathname}${current.search}${current.hash}`,
    );
  }
  return login.toString();
}

let redirectingToLogin = false;

function redirectToLogin(): void {
  if (AUTH_DISABLED || typeof window === 'undefined') return;
  if (window.location.pathname.endsWith('/login')) return;
  clearSession();
  if (redirectingToLogin) return;
  redirectingToLogin = true;
  window.location.replace(
    portalLoginUrl(window.location.href, import.meta.env.VITE_PORTAL_URL ?? '/'),
  );
}

interface TokenResponse {
  code?: number;
  data?: {
    token?: string;
    refreshToken?: string;
  };
}

let renewing: Promise<string | null> | null = null;

function renewSession(): Promise<string | null> {
  if (!renewing) {
    renewing = doRenew().finally(() => {
      renewing = null;
    });
  }
  return renewing;
}

async function doRenew(): Promise<string | null> {
  const current = readRefresh();
  if (!current) return null;
  try {
    const response = await fetch(`${IAM_BASE}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: current }),
    });
    if (!response.ok) {
      clearSession();
      return null;
    }
    const body = await response.json() as TokenResponse;
    if (body.code !== 0 || !body.data?.token) {
      clearSession();
      return null;
    }
    writeTokens(body.data.token, body.data.refreshToken || current);
    return body.data.token;
  } catch {
    // Network failure is not proof that the refresh token is invalid.
    return null;
  }
}

async function authorizedFetchOnce(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  allowRenew: boolean,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  Object.entries(authHeaders()).forEach(([key, value]) => headers.set(key, value));
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401 && allowRenew) {
    const renewed = await renewSession();
    if (renewed) return authorizedFetchOnce(input, init, false);
  }
  if (response.status === 401) redirectToLogin();
  return response;
}

export function authorizedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return authorizedFetchOnce(input, init, true);
}
