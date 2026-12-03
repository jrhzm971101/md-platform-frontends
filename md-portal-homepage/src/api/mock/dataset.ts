/*
 * mock 数据：三个演示账号，覆盖三种不同的平台权限。
 *
 * 为什么给三个账号而不是一个：门户首页最需要被看到的就是
 * 「有的平台我进得去、有的进不去」这件事。只给一个超管，卡片永远是三张全亮，
 * 权限过滤这条逻辑就等于没被验证过。
 */
import type { LoginResp, PortalUser } from '../types';
import { mockDelay } from './runtime';

interface MockAccount {
  username: string;
  password: string;
  user: PortalUser;
}

const ACCOUNTS: MockAccount[] = [
  {
    username: 'tanghu',
    password: 'admin123',
    user: {
      userId: '1',
      username: 'tanghu',
      displayName: '唐虎',
      role: 'SUPER_ADMIN',
      platforms: ['data', 'agent', 'personnel'],
      authProvider: 'local',
    },
  },
  {
    username: 'wang.fang',
    password: 'admin123',
    user: {
      userId: '2',
      username: 'wang.fang',
      displayName: '王芳',
      role: 'ADMIN',
      platforms: ['data', 'agent'],
      authProvider: 'local',
    },
  },
  {
    username: 'li.ming',
    password: 'viewer123',
    user: {
      userId: '3',
      username: 'li.ming',
      displayName: '李明',
      role: 'VIEWER',
      platforms: ['data'],
      authProvider: 'local',
    },
  },
];

/** 演示账号提示，登录页直接列出来（本地 mock 专用）。 */
export const DEMO_ACCOUNTS = ACCOUNTS.map((item) => ({
  username: item.username,
  password: item.password,
  role: item.user.role,
}));

export async function mockLogin(username: string, password: string): Promise<LoginResp> {
  const account = ACCOUNTS.find((item) => item.username === username.trim());
  // 与真实 iam 的错误文案保持一致，免得联调时才发现两边提示不一样。
  if (!account || account.password !== password) {
    await mockDelay(null, 400);
    throw new Error('用户名或密码错误');
  }
  const issued = await mockDelay(fakeJwt(account.user.username), 400);
  return {
    token: issued,
    // mock 不换票，但要给出与真 iam 同形状的字段，否则登录页落会话时会写进 undefined。
    refreshToken: '',
    expiresIn: 7200,
    userId: account.user.userId,
    username: account.user.username,
    role: account.user.role,
    platforms: account.user.platforms,
  };
}

export async function mockMe(username: string): Promise<PortalUser> {
  const account = ACCOUNTS.find((item) => item.username === username);
  if (!account) {
    await mockDelay(null, 200);
    throw new Error('登录已过期，请重新登录');
  }
  return mockDelay(account.user, 200);
}

/*
 * 造一个结构合法的假 JWT（签名段是假的，没人会验）。
 *
 * 特意做成真 JWT 的形状，而不是随便一个字符串：
 * 顶栏的「会话剩余时间」是从 exp 里算的，如果 token 不是 JWT，
 * 那条逻辑在 mock 模式下就永远走不到，等于没测过。
 */
function fakeJwt(subject: string, ttlSeconds = 7200): string {
  const encode = (value: unknown): string =>
    btoa(unescape(encodeURIComponent(JSON.stringify(value))))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const now = Math.floor(Date.now() / 1000);
  return [
    encode({ alg: 'RS256', typ: 'JWT', kid: 'mock' }),
    encode({ sub: subject, iss: 'mock', iat: now, exp: now + ttlSeconds }),
    'mock-signature',
  ].join('.');
}
