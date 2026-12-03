/*
 * mock 运行时开关。
 *
 * 默认走 mock，让前端可以脱离后端独立开发；
 * 接入真实后端时在 .env.local 里设 VITE_USE_MOCK=false 即可，
 * api/* 的函数签名与返回类型完全不变。
 */
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';

/*
 * 账号 / 角色接口的独立开关。
 *
 * 这两个模块的数据源是 md-iam，不在 data-platform 里。做「指标字典」的局部联调时
 * VITE_USE_MOCK=false 会把它们也指向真后端，于是 /api/accounts、/api/roles 返回 401，
 * 角色并出来的权限集是空的，AppShell 的 visibleGroups 被全部过滤掉 ——
 * 症状就是**左侧导航整条消失**，而页面上没有任何报错。
 *
 * 所以给它们一个独立开关：指标走真后端，账号/角色继续用本地种子。
 * 默认跟随 USE_MOCK，不改变「全真」与「全 mock」两种既有形态。
 */
export const USE_MOCK_RBAC =
  (import.meta.env.VITE_USE_MOCK_RBAC ?? String(USE_MOCK)) !== 'false';

if (USE_MOCK_RBAC && !USE_MOCK) {
  console.warn(
    '[data-hub] 局部联调：指标接口走真实后端，账号/角色仍用本地种子（改动不落库）。'
      + '要让账号/角色也走真后端，把 .env.local 的 VITE_USE_MOCK_RBAC 置为 false 并重启 dev server。',
  );
}

/** 统一 mock 时延，避免列表页一瞬间全部渲染造成「假数据」的错觉。 */
export function mockResolve<T>(value: T, delayMs = 120): Promise<T> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(value), delayMs);
  });
}

export function mockNotFound(what: string): never {
  throw new Error(`mock 数据里没有「${what}」`);
}
