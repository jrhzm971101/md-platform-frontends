import { computed, ref } from 'vue';
import {
  clearStoredSession,
  decodeJwtPayload,
  portalLoginUrl,
  readStoredRefreshToken,
  readStoredToken,
  readStoredUser,
  redirectToPortalLogin,
  writeStoredTokens,
  writeStoredUser,
} from '@md/frontend-core';
import type { PortalUser } from '@/api/types';

export { portalLoginUrl };

export const token = ref<string>(readStoredToken());
export const refreshToken = ref<string>(readStoredRefreshToken());
export const currentUser = ref<PortalUser | null>(readStoredUser<PortalUser>());
export const isLoggedIn = computed(() => Boolean(token.value && currentUser.value));

export function setSession(nextToken: string, nextRefresh: string, user: PortalUser): void {
  token.value = nextToken;
  refreshToken.value = nextRefresh;
  currentUser.value = user;
  writeStoredTokens(nextToken, nextRefresh);
  writeStoredUser(user);
}

export function updateTokens(nextToken: string, nextRefresh: string): void {
  token.value = nextToken;
  refreshToken.value = nextRefresh;
  writeStoredTokens(nextToken, nextRefresh);
}

export function setUser(user: PortalUser): void {
  currentUser.value = user;
  writeStoredUser(user);
}

export function clearSession(): void {
  token.value = '';
  refreshToken.value = '';
  currentUser.value = null;
  clearStoredSession();
}

export function redirectToLogin(): void {
  redirectToPortalLogin(import.meta.env.VITE_PORTAL_URL ?? '/', false, clearSession);
}

export function authHeaders(): Record<string, string> {
  return token.value ? { Authorization: `Bearer ${token.value}` } : {};
}

export function tokenExpiry(): Date | null {
  const exp = decodeJwtPayload(token.value)?.exp;
  return typeof exp === 'number' ? new Date(exp * 1000) : null;
}

export function sessionNeedsRenewal(now: Date = new Date()): boolean {
  const expiry = tokenExpiry();
  return Boolean(expiry && expiry.getTime() - now.getTime() < 5 * 60 * 1000);
}

export function sessionRemaining(now: Date = new Date()): string {
  const expiry = tokenExpiry();
  if (!expiry) return '—';
  const minutes = Math.floor((expiry.getTime() - now.getTime()) / 60_000);
  if (minutes <= 0) return '已过期';
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

export function greeting(hour: number = new Date().getHours()): string {
  if (hour < 6) return '夜深了';
  if (hour < 12) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}
