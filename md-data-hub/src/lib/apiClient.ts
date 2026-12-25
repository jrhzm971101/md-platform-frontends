import { createAuthHttp, readCurrentUsername } from '@md/frontend-core';
import { projectHeaders } from './projectScope';

export { ApiError, portalLoginUrl } from '@md/frontend-core';

const client = createAuthHttp({
  apiBase: import.meta.env.VITE_API_BASE ?? '',
  iamBase: import.meta.env.VITE_IAM_BASE ?? '',
  authDisabled: import.meta.env.VITE_AUTH_DISABLED === 'true',
  portalUrl: import.meta.env.VITE_PORTAL_URL ?? '/',
  headers: () => {
    const operator = readCurrentUsername();
    return {
      ...projectHeaders(),
      ...(operator ? { 'X-Operator': operator } : {}),
    };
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
