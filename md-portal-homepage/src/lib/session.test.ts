import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authHeaders,
  clearSession,
  currentUser,
  greeting,
  isLoggedIn,
  portalLoginUrl,
  refreshToken,
  sessionRemaining,
  sessionNeedsRenewal,
  setSession,
  setUser,
  token,
  tokenExpiry,
  updateTokens,
} from './session';
import type { PortalUser } from '@/api/types';

const user = (patch: Partial<PortalUser> = {}): PortalUser => ({
  userId: '1',
  username: 'tanghu',
  role: 'SUPER_ADMIN',
  platforms: ['data'],
  authProvider: 'local',
  ...patch,
});

/** 造一个结构合法的 JWT（签名段是假的，没人会验）。 */
function jwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown): string =>
    btoa(unescape(encodeURIComponent(JSON.stringify(value))))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  return `${encode({ alg: 'RS256' })}.${encode(payload)}.sig`;
}

function tokenExpiringIn(seconds: number): string {
  const now = Math.floor(Date.now() / 1000);
  return jwt({ sub: 'tanghu', iat: now, exp: now + seconds });
}

/*
 * sessionRemaining 的测试必须自己给 now —— 它算的是 (exp - now) 的分钟数，
 * 而 exp 是整数秒、Date.now() 带毫秒，直接跑会稳定地少几分钟
 * （3 小时变成 2 小时 59 分）。这里把 exp 一并返回，让调用方构造精确的 now。
 */
function signedToken(seconds: number): { token: string; expMs: number } {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + seconds;
  return { token: jwt({ sub: 'tanghu', iat: now, exp }), expMs: exp * 1000 };
}

beforeEach(() => {
  clearSession();
  localStorage.clear();
});

describe('会话读写', () => {
  it('未登录时 isLoggedIn 为假、不带 Authorization', () => {
    expect(isLoggedIn.value).toBe(false);
    expect(authHeaders()).toEqual({});
  });

  it('setSession 之后 isLoggedIn 为真，且 token 落进 localStorage', () => {
    setSession('t-1', 'r-1', user());
    expect(isLoggedIn.value).toBe(true);
    expect(localStorage.getItem('md.token')).toBe('t-1');
    expect(localStorage.getItem('md.refresh')).toBe('r-1');
    expect(authHeaders()).toEqual({ Authorization: 'Bearer t-1' });
  });

  it('clearSession 会把 token 和用户一起清掉', () => {
    setSession('t-1', 'r-1', user());
    clearSession();
    expect(isLoggedIn.value).toBe(false);
    expect(currentUser.value).toBeNull();
    expect(refreshToken.value).toBe('');
    expect(localStorage.getItem('md.token')).toBeNull();
    expect(localStorage.getItem('md.refresh')).toBeNull();
    expect(localStorage.getItem('md.user')).toBeNull();
  });

  it('只有 token 没有用户时不算登录（半截会话不该放进去）', () => {
    token.value = 't-1';
    expect(isLoggedIn.value).toBe(false);
  });

  it('setUser 只覆盖用户快照，不动 token', () => {
    setSession('t-1', 'r-1', user());
    setUser(user({ displayName: '唐虎', role: 'ADMIN' }));
    expect(token.value).toBe('t-1');
    expect(currentUser.value?.displayName).toBe('唐虎');
    expect(currentUser.value?.role).toBe('ADMIN');
  });

  it('updateTokens 只换两张票，不动用户快照', () => {
    setSession('t-1', 'r-1', user());
    updateTokens('t-2', 'r-2');
    expect(token.value).toBe('t-2');
    expect(refreshToken.value).toBe('r-2');
    expect(localStorage.getItem('md.token')).toBe('t-2');
    expect(localStorage.getItem('md.refresh')).toBe('r-2');
    expect(currentUser.value?.username).toBe('tanghu');
  });

  it('恢复会话时遇到坏 JSON 当作未登录，而不是把页面卡死', async () => {
    // 模块在导入时就读了 localStorage，所以要重置模块注册表再重新导入，
    // 才能走到"读存储"那段代码。
    vi.resetModules();
    localStorage.setItem('md.token', 't-1');
    localStorage.setItem('md.user', '{ 不是 json');
    const fresh = await import('./session');
    expect(fresh.currentUser.value).toBeNull();
    expect(fresh.isLoggedIn.value).toBe(false);
  });
});

describe('登录回跳地址', () => {
  it('保留原页面路径、查询串与锚点', () => {
    expect(
      portalLoginUrl('https://console.example.com/agent/models?tab=detail#runtime', '/'),
    ).toBe(
      'https://console.example.com/login?redirect=%2Fagent%2Fmodels%3Ftab%3Ddetail%23runtime',
    );
  });

  it('支持门户部署在子路径下', () => {
    expect(
      portalLoginUrl('https://console.example.com/data/alerts?level=P1', '/portal/'),
    ).toBe(
      'https://console.example.com/portal/login?redirect=%2Fdata%2Falerts%3Flevel%3DP1',
    );
  });
});

describe('tokenExpiry', () => {
  it('从 JWT 的 exp 里读过期时间', () => {
    token.value = tokenExpiringIn(3600);
    const expiry = tokenExpiry();
    expect(expiry).toBeInstanceOf(Date);
    expect(Math.round(((expiry as Date).getTime() - Date.now()) / 1000)).toBeCloseTo(3600, -1);
  });

  it('不是 JWT（段数不对）时返回 null，而不是崩掉', () => {
    token.value = 'mock-signature-only';
    expect(tokenExpiry()).toBeNull();
  });

  it('payload 不是合法 base64 / JSON 时返回 null', () => {
    token.value = 'a.@@@@.c';
    expect(tokenExpiry()).toBeNull();
  });

  it('没有 exp 字段时返回 null', () => {
    token.value = jwt({ sub: 'tanghu' });
    expect(tokenExpiry()).toBeNull();
  });
});

describe('sessionRemaining', () => {
  it('没有 token 时给占位符（mock 下不是 JWT，界面要能显示）', () => {
    expect(sessionRemaining()).toBe('—');
  });

  it('已过期时说已过期，不给负数', () => {
    const signed = signedToken(-60);
    token.value = signed.token;
    expect(sessionRemaining(new Date(signed.expMs + 1000))).toBe('已过期');
  });

  it('不足一小时按分钟显示', () => {
    const signed = signedToken(30 * 60);
    token.value = signed.token;
    expect(sessionRemaining(new Date(signed.expMs - 30 * 60 * 1000))).toBe('30 分钟');
  });

  it('超过一小时按小时 + 分钟显示', () => {
    const signed = signedToken(3 * 3600);
    token.value = signed.token;
    expect(sessionRemaining(new Date(signed.expMs - 3 * 3600 * 1000))).toBe('3 小时 0 分');
  });

  it('剩余 90 分钟显示为 1 小时 30 分', () => {
    const signed = signedToken(90 * 60);
    token.value = signed.token;
    expect(sessionRemaining(new Date(signed.expMs - 90 * 60 * 1000))).toBe('1 小时 30 分');
  });
});

describe('sessionNeedsRenewal', () => {
  it('剩余不足 5 分钟才提示要换票', () => {
    const signed = signedToken(10 * 60);
    token.value = signed.token;
    // 还剩 4 分钟：该换了
    expect(sessionNeedsRenewal(new Date(signed.expMs - 4 * 60 * 1000))).toBe(true);
    // 还剩 10 分钟：先不动
    expect(sessionNeedsRenewal(new Date(signed.expMs - 10 * 60 * 1000))).toBe(false);
  });

  it('token 不是 JWT 时返回 false，不要反复触发换票', () => {
    token.value = 'mock-signature-only';
    expect(sessionNeedsRenewal()).toBe(false);
  });
});

describe('greeting', () => {
  it('按小时给问候语，边界值归属下一档', () => {
    expect(greeting(2)).toBe('夜深了');
    expect(greeting(6)).toBe('早上好');
    expect(greeting(11)).toBe('早上好');
    expect(greeting(12)).toBe('中午好');
    expect(greeting(13)).toBe('中午好');
    expect(greeting(14)).toBe('下午好');
    expect(greeting(17)).toBe('下午好');
    expect(greeting(18)).toBe('晚上好');
    expect(greeting(23)).toBe('晚上好');
  });
});
