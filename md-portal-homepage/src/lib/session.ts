/*
 * 登录态：token + 用户快照。
 *
 * 为什么不用 Pinia：这份状态只有两个读写点（登录页写、顶栏读），
 * 一个 ref + 两个函数就够了，引入 store 只是多写一遍 action。
 *
 * 存储位置是 localStorage（不是 httpOnly cookie），这是**有意接受的权衡**：
 * 门户要在同一域名下的多个平台之间共享登录态，Bearer 头是最省事的载体。
 * 代价是 XSS 能拿到 token，所以渲染任何用户输入的地方都必须转义
 * （Vue 默认转义，别用 v-html）。想改成 httpOnly cookie 的话，
 * 得先让 iam 在登录响应里 Set-Cookie，并把所有平台都改成读 cookie。
 */
import { computed, ref } from 'vue';
import type { PortalUser } from '@/api/types';

/*
 * 存储键是**跨前端契约**，不是本地的实现细节。
 *
 * 门户、数据平台（md-data-hub）、以后的 agent/admin 控制台部署在同一个
 * origin 下（同一个 nginx 端口的不同路径前缀），localStorage 天然共享。
 * 只要键名一致，门户登录后跳过去就是已登录态，谁都不用传 token。
 *
 * 前缀用 md（Mindigital），与服务/仓库的 md-* 命名对齐；
 * 不要用 mp（md portal）—— 那是本地味道的名字，会被后来者当成"门户私有"而另起一个。
 * 改这里必须同步改 md-data-hub/src/lib/apiClient.ts。
 */
const TOKEN_KEY = 'md.token';
const REFRESH_KEY = 'md.refresh';
const USER_KEY = 'md.user';

function readToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

function readRefresh(): string {
  try {
    return localStorage.getItem(REFRESH_KEY) ?? '';
  } catch {
    return '';
  }
}

function readUser(): PortalUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PortalUser;
    return parsed && typeof parsed.username === 'string' ? parsed : null;
  } catch {
    // 存储不可用或内容坏了：当作未登录，不要因为一份坏数据把页面卡死。
    return null;
  }
}

export const token = ref<string>(readToken());
/** 刷新票。换访问票用，7 天有效 —— 它是"还能不能续命"的唯一凭证。 */
export const refreshToken = ref<string>(readRefresh());
export const currentUser = ref<PortalUser | null>(readUser());

export const isLoggedIn = computed(() => Boolean(token.value && currentUser.value));

export function setSession(nextToken: string, nextRefresh: string, user: PortalUser): void {
  token.value = nextToken;
  refreshToken.value = nextRefresh;
  currentUser.value = user;
  try {
    localStorage.setItem(TOKEN_KEY, nextToken);
    localStorage.setItem(REFRESH_KEY, nextRefresh);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // 忽略：存储不可用时仅本次会话生效
  }
}

/**
 * 只换两张票，不动用户快照。
 *
 * 单独一个函数是因为换票发生在传输层（任何请求的 401 都会触发），
 * 那时候手上只有票，没有新的用户信息，也不该顺手把快照改掉。
 */
export function updateTokens(nextToken: string, nextRefresh: string): void {
  token.value = nextToken;
  refreshToken.value = nextRefresh;
  try {
    localStorage.setItem(TOKEN_KEY, nextToken);
    localStorage.setItem(REFRESH_KEY, nextRefresh);
  } catch {
    // 忽略
  }
}

/** 只更新用户快照（登录后补拉 me、或刷新页面后重新校验）。 */
export function setUser(user: PortalUser): void {
  currentUser.value = user;
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // 忽略
  }
}

export function clearSession(): void {
  token.value = '';
  refreshToken.value = '';
  currentUser.value = null;
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // 忽略
  }
}

let redirectingToLogin = false;

/**
 * 统一登录地址。portalBase 允许门户挂在前缀下，默认使用站点根路径。
 */
export function portalLoginUrl(currentHref: string, portalBase = '/'): string {
  const current = new URL(currentHref);
  const base = new URL(portalBase || '/', current.origin);
  const baseHref = base.href.endsWith('/') ? base.href : `${base.href}/`;
  const login = new URL('login', baseHref);
  if (current.pathname !== login.pathname) {
    login.searchParams.set(
      'redirect',
      `${current.pathname}${current.search}${current.hash}`,
    );
  }
  return login.toString();
}

/** 会话失效时清理本地状态并立即回登录页，登录后会回到当前地址。 */
export function redirectToLogin(): void {
  if (typeof window === 'undefined') return;
  if (window.location.pathname.endsWith('/login')) return;
  clearSession();
  if (redirectingToLogin) return;
  redirectingToLogin = true;
  window.location.replace(
    portalLoginUrl(window.location.href, import.meta.env.VITE_PORTAL_URL ?? '/'),
  );
}

export function authHeaders(): Record<string, string> {
  return token.value ? { Authorization: `Bearer ${token.value}` } : {};
}

/**
 * 访问票是不是快到期了（剩余不足 5 分钟）。
 *
 * 只在能读出 exp 时给判断：读不出来（不是 JWT）一律返回 false，
 * 免得因为解析失败而反复触发换票。
 */
export function sessionNeedsRenewal(now: Date = new Date()): boolean {
  const expiry = tokenExpiry();
  if (!expiry) return false;
  return expiry.getTime() - now.getTime() < 5 * 60 * 1000;
}

/**
 * 从 JWT 里读出过期时间。**只用于界面展示**（顶栏显示还剩多久），
 * 绝不能拿它做鉴权判断 —— 内容未验签，改本地存储就能伪造。
 * 真正的判断在后端，401 由请求层兜底。
 */
export function tokenExpiry(): Date | null {
  const parts = token.value.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(decodeURIComponent(escape(atob(payload)))) as { exp?: number };
    return typeof decoded.exp === 'number' ? new Date(decoded.exp * 1000) : null;
  } catch {
    return null;
  }
}

/** 剩余有效期文案。取不到（mock 模式下 token 不是 JWT）返回「—」。 */
export function sessionRemaining(now: Date = new Date()): string {
  const expiry = tokenExpiry();
  if (!expiry) return '—';
  const minutes = Math.floor((expiry.getTime() - now.getTime()) / 60000);
  if (minutes <= 0) return '已过期';
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

/** 按小时给问候语。门户首页的第一句话，值得单独一个函数（也便于单测）。 */
export function greeting(hour: number = new Date().getHours()): string {
  if (hour < 6) return '夜深了';
  if (hour < 12) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}
