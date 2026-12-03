/*
 * 认证接口。两个函数刻意分开、不做编排：
 * 调用方（登录页）按「登录 → 存 token → 拉 profile → 存 profile」平铺直叙地写，
 * 比在这里套一层 loginAndLoadProfile 更容易读懂出错时停在了一步。
 */
import type { LoginResp, PortalUser } from './types';
import { apiJson, renewSession } from './http';
import { USE_MOCK } from './mock/runtime';
import { mockLogin, mockMe } from './mock/dataset';
import { refreshToken } from '@/lib/session';

export async function login(username: string, password: string): Promise<LoginResp> {
  if (USE_MOCK) return mockLogin(username, password);
  return apiJson<LoginResp>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

/** 当前用户（需登录态）。登录响应里没有 displayName，所以登录后要再拉一次它。 */
export async function fetchMe(usernameForMock: string): Promise<PortalUser> {
  if (USE_MOCK) return mockMe(usernameForMock);
  return apiJson<PortalUser>('/api/auth/me');
}

/**
 * 登出：先让 iam 作废这两张票，再由调用方清本地会话。
 *
 * 顺序不能反 —— 先清本地就拿不到票去作废了，那张票会一直有效到自然过期。
 * 通知失败也必须放行：对用户来说"退出"这个动作必须总是成功，
 * 不能因为 iam 抖了一下就把人锁在门户里。
 */
export async function logout(): Promise<void> {
  // mock 模式没有服务端会话要作废，直接返回。
  if (USE_MOCK) return;
  try {
    await apiJson<void>('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: refreshToken.value, allDevices: false }),
    });
  } catch (err) {
    console.warn('[portal] 通知 iam 作废令牌失败，仅清本地会话', err);
  }
}

/**
 * 进页面时先看一眼票还剩多久：不足 5 分钟就先换掉。
 *
 * 为什么要提前换而不是等 401：门户首页本身不发任何请求，
 * 光靠 401 兜底的话，用户会一直看到顶栏写着「已过期」却什么都不会发生 ——
 * 等他点了某个平台的入口才触发换票，那一下就慢了半拍。
 */
export async function ensureFreshSession(): Promise<void> {
  if (USE_MOCK) return;
  await renewSession();
}
