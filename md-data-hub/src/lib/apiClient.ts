/*
 * 统一传输层。所有 api/* 模块只能通过这里发请求。
 *
 * 除了原有的"项目作用域头 + 错误解析"，这里还兜住两件与登录有关的事，
 * 业务代码一行都不用改：
 *
 *   1. 带上登录票。票是**门户**（md-portal-homepage）登录时写进 localStorage 的，
 *      这里只读。所以下面两个 KEY 必须与门户的 lib/session.ts 保持一致 ——
 *      两边同一个 origin（同一个端口），localStorage 天然共享，KEY 对了票就通了。
 *   2. 401 自救。访问票只有 30 分钟，过期时用刷新票换一张再原样重放一次，
 *      用户感知不到换票。刷新票也废了才清票，让页面回到"未登录"。
 *
 * 这份实现与门户的 api/http.ts 是同一套逻辑（暂时复制，等第三个前端出现再抽公共包）。
 */
import { projectHeaders } from './projectScope';
import { AUTH_DISABLED } from './session';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** 平台接口来源；mock 模式下由 api/mock 拦截，不会真的发出去。 */
export const API_BASE = import.meta.env.VITE_API_BASE ?? '';

/**
 * md-iam 的来源。留空 = 同源（走入口 nginx / 网关）。
 *
 * 刻意与 API_BASE 分开：API_BASE 是**本平台的业务接口**（部署时是 /data-platform），
 * 而换票打的是 iam 的 /api/auth/refresh，不归 data-platform 管。
 * 混用一个变量会把换票请求发到 /data-platform/api/auth/refresh，必然 404。
 */
const IAM_BASE = import.meta.env.VITE_IAM_BASE ?? '';

/** 与门户共用的存储键。改这里必须同时改 md-portal-homepage/src/lib/session.ts。 */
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

function writeTokens(access: string, refresh: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
  } catch {
    // 忽略：存储不可用时仅本次会话生效
  }
}

function clearTokens(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // 忽略
  }
}

let redirectingToLogin = false;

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

export function redirectToLogin(): void {
  if (AUTH_DISABLED || typeof window === 'undefined') return;
  if (window.location.pathname.endsWith('/login')) return;
  clearTokens();
  if (redirectingToLogin) return;
  redirectingToLogin = true;
  window.location.replace(
    portalLoginUrl(window.location.href, import.meta.env.VITE_PORTAL_URL ?? '/'),
  );
}

/** 登录票请求头。关闭鉴权时一个都不发（带着过期票比不带更容易被 401）。 */
export function authHeaders(): Record<string, string> {
  const token = AUTH_DISABLED ? '' : readToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function buildUrl(
  path: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  const url = `${API_BASE}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

export async function apiResponse(path: string, init?: RequestInit): Promise<Response> {
  return apiResponseOnce(path, init, true);
}

async function apiResponseOnce(
  path: string,
  init: RequestInit | undefined,
  allowRenew: boolean,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  for (const [key, value] of Object.entries(projectHeaders())) headers.set(key, value);
  for (const [key, value] of Object.entries(authHeaders())) headers.set(key, value);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(path, { ...init, headers });

  // 401：票不能用了，换一张再重放一次。只重放一次 —— 重放回来还是 401
  // 就说明问题不在票上（比如这个账号没有被授权进数据平台），再换下去就是死循环。
  if (response.status === 401 && allowRenew) {
    const renewed = await renewSession();
    if (renewed) return apiResponseOnce(path, init, false);
  }

  if (!response.ok) {
    if (response.status === 401) redirectToLogin();
    throw new ApiError(await readApiError(response), response.status);
  }
  return response;
}

/**
 * 单飞：并发的多个 401 只会真的换一次票，其余请求等这同一个 Promise。
 *
 * 不做单飞会出事 —— 数据平台首页会同时发好几个查询，每个 401 都去换一次票，
 * 而刷新票是一次一换的：第 2 个开始拿的就是已作废的旧刷新票，会命中 iam 的重放检测，
 * 把整条票链作废，好端端地把用户踢下线。
 */
let renewing: Promise<string | null> | null = null;

export function renewSession(): Promise<string | null> {
  if (!renewing) {
    renewing = doRenew().finally(() => {
      renewing = null;
    });
  }
  return renewing;
}

/** /api/auth/refresh 的响应体（md-iam 的 R<TokenResp>）。 */
interface TokenRespBody {
  code?: number;
  data?: { token?: string; refreshToken?: string };
}

/** 换票。@returns 新的访问票；换不到返回 null（票已失效、或只是网络抖动）。 */
async function doRenew(): Promise<string | null> {
  const current = readRefresh();
  if (!current) return null;

  let text: string;
  try {
    const response = await fetch(`${IAM_BASE}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: current }),
    });
    if (!response.ok) {
      // 刷新票也废了（过期/已登出/判定重放）：清掉，页面会回到未登录态。
      clearTokens();
      return null;
    }
    text = await response.text();
  } catch {
    // 网络问题，不是票的问题：原样保留，下一次请求还会再来试。
    return null;
  }

  let body: TokenRespBody | null;
  try {
    body = JSON.parse(text) as TokenRespBody;
  } catch {
    body = null;
  }
  if (!body || body.code !== 0 || !body.data?.token) {
    clearTokens();
    return null;
  }
  // 换票是轮换式的：iam 每次都给一张新的刷新票，必须一起收好。
  writeTokens(body.data.token, body.data.refreshToken || current);
  return body.data.token;
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiResponse(path, init);
  return (await response.json()) as T;
}

/** 优先读后端 { error } / { message }，回落到状态文本。 */
export async function readApiError(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  if (text) {
    try {
      const body = JSON.parse(text) as { error?: unknown; message?: unknown };
      if (typeof body.error === 'string' && body.error) return body.error;
      if (typeof body.message === 'string' && body.message) return body.message;
    } catch {
      if (text.length < 400) return text;
    }
  }
  return statusFallback(response.status);
}

function statusFallback(status: number): string {
  if (status === 401) return '未登录或登录已过期，请重新登录';
  if (status === 403) return '无权限执行该操作';
  return `请求失败 (${status})`;
}
