import { describe, expect, it } from 'vitest';
import {
  accountIsSuperuser,
  computePermissions,
  hasPermission,
  roleLabel,
} from './session';
import type { Account, Role } from '@/api/types';

const role = (name: string, perms: string[]): Role => ({
  name,
  desc: '',
  perms,
  builtin: true,
  accountCount: 0,
  updatedAt: '2026-09-01T00:00:00.000Z',
});

const account = (roles: string[]): Account => ({
  login: 'u1',
  name: '张三',
  email: 'u1@example.com',
  roles,
  status: 'ACTIVE',
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
});

const ROLES = [
  role('Admin', ['*']),
  role('风控', ['indicator.view', 'alert.config']),
  role('运营', ['indicator.view', 'report.view']),
];

describe('computePermissions', () => {
  it('多角色取并集：绑两个角色不会互相覆盖', () => {
    const perms = computePermissions(account(['风控', '运营']), ROLES);
    expect(perms.sort()).toEqual(['alert.config', 'indicator.view', 'report.view']);
  });

  it('同一权限点被多个角色重复提供时只出现一次', () => {
    const perms = computePermissions(account(['风控', '运营']), ROLES);
    expect(perms.filter((item) => item === 'indicator.view')).toHaveLength(1);
  });

  it('账号绑了已被删除的角色时静默跳过，不影响其它角色的权限', () => {
    const perms = computePermissions(account(['风控', '已删除的角色']), ROLES);
    expect(perms.sort()).toEqual(['alert.config', 'indicator.view']);
  });

  it('没有账号（未登录 / 账号被删）时权限为空', () => {
    expect(computePermissions(undefined, ROLES)).toEqual([]);
  });

  it('角色表还没加载出来时不会崩，只是暂时没有权限', () => {
    expect(computePermissions(account(['风控']), [])).toEqual([]);
  });
});

describe('hasPermission', () => {
  it('不配权限点的公开功能对所有人可见', () => {
    expect(hasPermission([], undefined)).toBe(true);
  });

  it('通配权限覆盖一切具体权限点', () => {
    expect(hasPermission(['*'], 'system.rbac')).toBe(true);
  });

  it('没有该权限点时拒绝', () => {
    expect(hasPermission(['indicator.view'], 'system.rbac')).toBe(false);
  });

  it('空权限集不会因为 undefined 之外的输入而放行', () => {
    expect(hasPermission([], 'alert.list')).toBe(false);
  });
});

describe('accountIsSuperuser', () => {
  it('只认通配符 *', () => {
    expect(accountIsSuperuser(['*'])).toBe(true);
    expect(accountIsSuperuser(['indicator.view', 'alert.list'])).toBe(false);
    expect(accountIsSuperuser([])).toBe(false);
  });
});

describe('roleLabel', () => {
  it('Admin 翻成中文，其余内置角色名本身就是中文', () => {
    expect(roleLabel('Admin')).toBe('平台管理员');
    expect(roleLabel('风控')).toBe('风控');
  });
});
