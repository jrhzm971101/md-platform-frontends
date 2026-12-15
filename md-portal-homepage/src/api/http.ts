import {
  authHeaders,
  clearSession,
  redirectToLogin,
  refreshToken,
  updateTokens,
} from '@/lib/session';
import type { LoginResp } from './types';

/*
 * 传输层：唯一发请求的地方。这里只管两件事 —— 解析统一响应体、处理 401。
 *
 * 一、HTTP 状态码和 body.code 都要看。
 * iam 的错误响应体是 R{code,msg,data}。GlobalExceptionHandler 已经把业务码映射成
 * 真实的 HTTP 状态（401/403/429…），但 body.code 仍然要校验：网关会自己造错误体、
 * Spring Security 的 401 干脆是空 body，两条路上的形状并不统一。
 * 只看 response.ok 的后果是「拿着 data=null 去写会话」——
 * 页面跳过去了又立刻被弹回登录页，且没有任何错误提示，极难查。
 *
 * 二、401 要自己救一次。
 * 访问票只有 30 分钟，用户开着页面不动就会过期。收到 401 时先用刷新票换一张新的访问票、
 * 再把原请求原样重放一次；只要刷新票（7 天）还在，用户就感知不到换过票。
 * 刷新票也失效了，才清掉会话回到登录页。
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code: number;

  constructor(message: string, status: number, code: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** 留空 = 走 vite 代理（同源），生产由网关统一入口。 */
export const API_BASE = import.meta.env.VITE_API_BASE ?? '';

/** md-iam 的统一响应包装（md-common-core 的 R）。 */
interface R<T> {
  code: number;
  msg: string;
  data: T;
}

const OK_CODE = 0;

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  return apiJsonOnce<T>(path, init, true);
}

async function apiJsonOnce<T>(path: string, init: RequestInit | undefined, allowRenew: boolean): Promise<T> {
  const headers = new Headers(init?.headers);
  // 默认带上 Bearer：门户的接口除登录外都要登录态。
  for (const [key, value] of Object.entries(authHeaders())) headers.set(key, value);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const text = await response.text();

  // 401：这张访问票不能用了，换一张再重放一次。只重放一次 —— 重放回来还是 401
  // 就说明问题不在票上（比如后端把这个人禁了），再换下去就是死循环。
  // 登录/换票两个接口不在此列：它们手上没有"上一张票"可换，401 就是真的失败了。
  if (response.status === 401 && allowRenew && !NO_RENEW_PATHS.includes(path)) {
    const renewed = await renewSession();
    if (renewed) return apiJsonOnce<T>(path, init, false);
  }

  // 非 2xx：可能是 Spring Security 的 401（空 body），也可能是别的服务返回的裸错误体。
  if (!response.ok) {
    if (response.status === 401 && !NO_RENEW_PATHS.includes(path)) {
      redirectToLogin();
    }
    throw new ApiError(readMessage(text) ?? statusFallback(response.status), response.status, response.status);
  }
  if (!text) {
    throw new ApiError('服务返回了空响应', response.status, response.status);
  }

  let body: R<T>;
  try {
    body = JSON.parse(text) as R<T>;
  } catch {
    throw new ApiError('响应不是合法 JSON', response.status, response.status);
  }
  // 关键的一步：HTTP 200 但业务码不为 0，仍然是失败。
  if (body.code !== OK_CODE) {
    throw new ApiError(body.msg || `请求失败 (code=${body.code})`, response.status, body.code);
  }
  return body.data;
}

/** 这两个接口的 401 不该触发换票：见 apiJsonOnce 里的说明。 */
const NO_RENEW_PATHS = ['/api/auth/login', '/api/auth/refresh'];

/**
 * 单飞：并发的多个 401 只会真的换一次票，其余请求等这同一个 Promise。
 *
 * 不做单飞会出大问题：页面同时发 5 个请求就会有 5 个 401、换 5 次票，
 * 而刷新票是一次一换的 —— 第 2~5 次拿着已经作废的旧刷新票去换，会命中 iam 的
 * 重放检测，把整条票链作废，好端端地把用户踢下线。这是刷新票方案里最容易踩的坑。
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

/** 换票。@returns 新的访问票；换不到返回 null（会话已清、或只是网络抖动）。 */
async function doRenew(): Promise<string | null> {
  const current = refreshToken.value;
  if (!current) return null;

  let text: string;
  try {
    const response = await fetch(`${API_BASE}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: current }),
    });
    if (!response.ok) {
      // 刷新票也废了（过期/被登出/判定重放）：清掉会话。留着只会让人卡在
      // "点什么都没反应"的状态，不如明确回到登录页。
      clearSession();
      return null;
    }
    text = await response.text();
  } catch {
    // 网络问题，不是票的问题：会话原样保留，下一次请求还会再来试。
    return null;
  }

  const body = parseR<LoginResp>(text);
  if (!body || body.code !== OK_CODE || !body.data?.token) {
    clearSession();
    return null;
  }
  // 换票是轮换式的：iam 每次都会给一张新的刷新票，必须一起收好，旧的下轮就不能用了。
  // 返回值缺失时退回旧值，免得把会话弄成空壳。
  updateTokens(body.data.token, body.data.refreshToken || current);
  return body.data.token;
}

function parseR<T>(text: string): R<T> | null {
  try {
    return text ? (JSON.parse(text) as R<T>) : null;
  } catch {
    return null;
  }
}

/** 依次尝试后端可能用的字段名；都没有就返回 null 交给调用方兜底。 */
function readMessage(text: string): string | null {
  if (!text) return null;
  try {
    const body = JSON.parse(text) as { msg?: unknown; message?: unknown; error?: unknown };
    for (const key of ['msg', 'message', 'error'] as const) {
      const value = body[key];
      if (typeof value === 'string' && value) return value;
    }
  } catch {
    if (text.length < 300) return text;
  }
  return null;
}

function statusFallback(status: number): string {
  if (status === 401) return '未登录或登录已过期，请重新登录';
  if (status === 403) return '无权限执行该操作';
  return `请求失败 (${status})`;
}
