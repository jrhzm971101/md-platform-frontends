import { createAuthHttp, readCurrentUsername } from '@md/frontend-core';

export const AUTH_DISABLED = import.meta.env.VITE_AUTH_DISABLED === 'true';

const client = createAuthHttp({
  apiBase: import.meta.env.VITE_API_BASE ?? '',
  iamBase: import.meta.env.VITE_IAM_BASE ?? '',
  authDisabled: AUTH_DISABLED,
  portalUrl: import.meta.env.VITE_PORTAL_URL ?? '/',
  headers: (): Record<string, string> => {
    const operator = readCurrentUsername();
    return operator ? { 'X-Operator': operator } : {};
  },
});

export const {
  API_BASE,
  apiJson,
  apiResponse,
  authHeaders,
  buildUrl,
  readApiError,
  redirectToLogin,
  renewSession,
} = client;
