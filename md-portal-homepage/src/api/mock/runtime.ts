/*
 * mock 运行时开关。
 *
 * 默认 **true**（与 md-data-hub 的默认相反，那边默认 mock 是为了脱离后端开发业务页；
 * 这里默认 mock 是因为 iam 的库还没迁到共享 MySQL，真实登录链路暂时打不通，
 * 默认 mock 至少能让门户先跑起来评审 UI）。接入真实 iam 时在 .env.local 里
 * 设 VITE_USE_MOCK=false 即可，api/* 的函数签名与返回类型完全不变。
 */
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';

/** 统一 mock 时延：让加载态可见，避免"一瞬间就出来了"造成的假象。 */
export function mockDelay<T>(value: T, delayMs = 320): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), delayMs));
}
