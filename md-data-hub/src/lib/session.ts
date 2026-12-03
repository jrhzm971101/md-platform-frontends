/*
 * 当前登录账号与权限推导。
 *
 * 账号本身来自 /api/accounts，权限来自 /api/roles，这里只负责
 * 「把角色并成权限集合」这一件事，并且是纯函数 —— 便于单测。
 *
 * 之所以不用 Pinia：这一份状态只有一个读写点（顶栏账号选择器）
 * 和若干只读点（导航过滤、按钮显隐），ref + computed 就够了，
 * 引入 store 反而要多写一遍 action / getter。
 */
import { ref } from 'vue';
import type { Account, Role } from '@/api/types';

/*
 * 联调期总开关：与后端 md.security.enabled 一一对应，一起开一起关。
 *
 * true = 关闭登录与鉴权：请求不再附 Authorization 头，can() 一律放行。
 * 生产必须保持 false（不设即为 false）。
 *
 * 为什么前端也要关：后端即便把路径全放行，只要请求里带一个过期/伪造的 token，
 * 依旧会被拦成 401（实测）——"鉴权关了还得带着一个正确的 token"是本末倒置。
 */
export const AUTH_DISABLED = import.meta.env.VITE_AUTH_DISABLED === 'true';

const STORAGE_KEY = 'dh.login';

function readStored(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? 'tanghu';
  } catch {
    return 'tanghu';
  }
}

export const currentLogin = ref<string>(readStored());

export function setCurrentLogin(login: string): void {
  currentLogin.value = login;
  try {
    localStorage.setItem(STORAGE_KEY, login);
  } catch {
    // 忽略：存储不可用时仅本次会话生效
  }
}

/**
 * 角色集合 → 权限集合。
 *
 * 规则：任一角色带 '*' 就是全量权限（Admin）；
 * 角色名在角色表里找不到时静默跳过 —— 账号绑了已被删除的角色是常见脏数据，
 * 不应该让整个页面因为一个坏引用而渲染不出来。
 */
export function computePermissions(account: Account | undefined, roles: Role[]): string[] {
  if (!account) return [];
  const keys = new Set<string>();
  for (const roleName of account.roles) {
    const role = roles.find((item) => item.name === roleName);
    if (!role) continue;
    for (const perm of role.perms) keys.add(perm);
  }
  return [...keys];
}

export function hasPermission(perms: string[], key: string | undefined): boolean {
  if (!key) return true;
  if (accountIsSuperuser(perms)) return true;
  return perms.includes(key);
}

export function accountIsSuperuser(perms: string[]): boolean {
  return perms.includes('*');
}

/** 角色名的中文展示：内置角色名本身就是中文，Admin 单独翻一下。 */
export function roleLabel(name: string): string {
  return name === 'Admin' ? '平台管理员' : name;
}
