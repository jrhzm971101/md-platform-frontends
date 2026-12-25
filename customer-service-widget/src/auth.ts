import {
  clearStoredSession,
  createAuthHttp,
  portalLoginUrl,
  readCurrentUsername,
  readStoredToken,
} from '@md/frontend-core';

const CUSTOMER_SERVICE_PREFIX = 'md.customer-service-widget:v1:';
export const AUTH_DISABLED = import.meta.env.VITE_AUTH_DISABLED === 'true';
export { portalLoginUrl };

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
    clearFrom(window.localStorage);
  } catch {
    // Storage may be blocked in private mode.
  }
}

function clearSession(): void {
  clearStoredSession();
  clearCustomerServiceHistory();
}

const client = createAuthHttp({
  apiBase: '',
  iamBase: import.meta.env.VITE_IAM_BASE ?? '',
  authDisabled: AUTH_DISABLED,
  portalUrl: import.meta.env.VITE_PORTAL_URL ?? '/',
  rawResponses: true,
  onSessionCleared: clearSession,
  headers: (): Record<string, string> => {
    const operator = readCurrentUsername();
    return operator ? { 'X-Operator': operator } : {};
  },
});

export const readToken = readStoredToken;
export const currentUsername = readCurrentUsername;
export const authHeaders = client.authHeaders;
export const hasSession = (): boolean => AUTH_DISABLED || Boolean(readStoredToken());

export function authorizedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return client.apiResponse(String(input), init);
}
