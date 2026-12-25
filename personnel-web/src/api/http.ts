import { createAuthHttp } from '@md/frontend-core';
import {
  clearSession,
  refreshToken,
  token,
  updateTokens,
} from '@/lib/session';

export { ApiError } from '@md/frontend-core';

const client = createAuthHttp({
  apiBase: import.meta.env.VITE_API_BASE ?? '',
  iamBase: import.meta.env.VITE_API_BASE ?? '',
  getToken: () => token.value,
  getRefreshToken: () => refreshToken.value,
  onTokensUpdated: updateTokens,
  onSessionCleared: clearSession,
  unwrapEnvelope: true,
  noRenewPaths: ['/api/auth/login', '/api/auth/refresh'],
});

export const {
  API_BASE,
  apiJson,
  renewSession,
} = client;
