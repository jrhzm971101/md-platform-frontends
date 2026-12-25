const TOKEN_KEY = 'md.token';
const REFRESH_KEY = 'md.refresh';
const USER_KEY = 'md.user';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStoredToken(): string {
  try {
    return storage()?.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function readStoredRefreshToken(): string {
  try {
    return storage()?.getItem(REFRESH_KEY) ?? '';
  } catch {
    return '';
  }
}

export function readStoredUser<T = unknown>(): T | null {
  try {
    const raw = storage()?.getItem(USER_KEY);
    return raw ? JSON.parse(raw) as T : null;
  } catch {
    return null;
  }
}

export function writeStoredTokens(access: string, refresh: string): void {
  try {
    storage()?.setItem(TOKEN_KEY, access);
    storage()?.setItem(REFRESH_KEY, refresh);
  } catch {
    // Storage can be unavailable in private mode; the current request still works.
  }
}

export function writeStoredUser(user: unknown): void {
  try {
    storage()?.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // Ignore unavailable storage.
  }
}

export function clearStoredSession(): void {
  try {
    storage()?.removeItem(TOKEN_KEY);
    storage()?.removeItem(REFRESH_KEY);
    storage()?.removeItem(USER_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}

export function decodeJwtPayload(token = readStoredToken()): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function readCurrentUsername(token = readStoredToken()): string {
  const preferred = decodeJwtPayload(token)?.preferred_username;
  if (typeof preferred === 'string' && preferred.trim()) return preferred.trim();
  const user = readStoredUser<{ username?: unknown }>();
  return typeof user?.username === 'string' ? user.username.trim() : '';
}

export function readCurrentUserId(token = readStoredToken()): string {
  const subject = decodeJwtPayload(token)?.sub;
  return typeof subject === 'string' ? subject.trim() : '';
}

export function portalLoginUrl(currentHref: string, portalBase = '/'): string {
  const current = new URL(currentHref);
  const base = new URL(portalBase || '/', current.origin);
  const baseHref = base.href.endsWith('/') ? base.href : `${base.href}/`;
  const login = new URL('login', baseHref);
  if (current.pathname !== login.pathname) {
    login.searchParams.set('redirect', `${current.pathname}${current.search}${current.hash}`);
  }
  return login.toString();
}

let redirecting = false;

export function redirectToPortalLogin(
  portalUrl: string,
  disabled = false,
  onClear: () => void = clearStoredSession,
): void {
  if (disabled || typeof window === 'undefined') return;
  if (window.location.pathname.endsWith('/login')) return;
  onClear();
  if (redirecting) return;
  redirecting = true;
  window.location.replace(portalLoginUrl(window.location.href, portalUrl || '/'));
}
