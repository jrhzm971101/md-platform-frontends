// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearStoredSession,
  decodeJwtPayload,
  readCurrentUserId,
  readCurrentUsername,
  readStoredToken,
  writeStoredTokens,
  writeStoredUser,
} from './session';

function jwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none' })}.${encode(payload)}.`;
}

describe('shared session storage', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('stores access and refresh tokens under the platform-standard keys', () => {
    writeStoredTokens('access-token', 'refresh-token');
    expect(localStorage.getItem('md.token')).toBe('access-token');
    expect(localStorage.getItem('md.refresh')).toBe('refresh-token');
    expect(readStoredToken()).toBe('access-token');
  });

  it('reads identity from JWT claims before the cached user record', () => {
    writeStoredTokens(jwt({ preferred_username: 'from-jwt', sub: '42' }), 'refresh');
    writeStoredUser({ username: 'from-local-storage' });
    expect(decodeJwtPayload()?.sub).toBe('42');
    expect(readCurrentUsername()).toBe('from-jwt');
    expect(readCurrentUserId()).toBe('42');
  });

  it('clears all shared authentication state', () => {
    writeStoredTokens('access', 'refresh');
    writeStoredUser({ username: 'admin' });
    clearStoredSession();
    expect(localStorage.getItem('md.token')).toBeNull();
    expect(localStorage.getItem('md.refresh')).toBeNull();
    expect(localStorage.getItem('md.user')).toBeNull();
  });
});
