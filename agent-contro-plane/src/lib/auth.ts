import {
  decodeJwtPayload,
  portalLoginUrl,
  readCurrentUserId,
  readCurrentUsername,
} from '@md/frontend-core';
import { readStoredToken } from '@md/frontend-core';
import {
  AUTH_DISABLED,
  authHeaders,
  redirectToLogin,
  renewSession,
} from './sessionClient';

export {
  AUTH_DISABLED,
  authHeaders,
  portalLoginUrl,
  readStoredToken as readToken,
  readCurrentUserId,
  readCurrentUsername,
  redirectToLogin,
  renewSession,
};

export const PLATFORM_PERMISSION_WILDCARD = '*';

export function readPlatformPermissions(): Set<string> | null {
  const payload = decodeJwtPayload();
  if (!payload) return null;
  const role = typeof payload.role === 'string' ? payload.role.replace(/^ROLE_/, '') : '';
  if (role === 'SUPER_ADMIN') return new Set([PLATFORM_PERMISSION_WILDCARD]);
  const permissions =
    payload.platform_permissions && typeof payload.platform_permissions === 'object'
      ? (payload.platform_permissions as Record<string, unknown>).agent
      : null;
  return Array.isArray(permissions) ? new Set(permissions.map(String)) : new Set();
}

export function isToolApprover(): boolean {
  if (AUTH_DISABLED) return true;
  const payload = decodeJwtPayload();
  if (!payload) return false;
  const role = typeof payload.role === 'string' ? payload.role.replace(/^ROLE_/, '') : '';
  if (role === 'ADMIN' || role === 'SUPER_ADMIN') return true;
  const permissions = readPlatformPermissions();
  return Boolean(
    permissions
      && (permissions.has(PLATFORM_PERMISSION_WILDCARD)
        || permissions.has('approval:review')
        || permissions.has('agent:manage')),
  );
}
