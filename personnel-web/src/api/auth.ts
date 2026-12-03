import type { PortalUser } from './types';
import { apiJson, renewSession } from './http';
import { refreshToken } from '@/lib/session';

/** 当前用户。登录动作由统一门户负责，Personnel 平台只读取共享会话。 */
export const fetchMe = (): Promise<PortalUser> => apiJson<PortalUser>('/api/auth/me');

export async function logout(): Promise<void> {
  try {
    await apiJson<void>('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: refreshToken.value, allDevices: false }),
    });
  } catch (error) {
    console.warn('[personnel] 通知 IAM 作废令牌失败', error);
  }
}

export const ensureFreshSession = (): Promise<string | null> => renewSession();
