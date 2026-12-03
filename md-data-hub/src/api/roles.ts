import { apiJson, buildUrl } from '@/lib/apiClient';
import { accounts, allPermissionKeys, permissionTree, roles } from './mock/dataset';
import { USE_MOCK_RBAC, mockResolve } from './mock/runtime';
import type { PermissionNode, Role } from './types';

export interface RbacPayload {
  roles: Role[];
  permissionTree: PermissionNode[];
  allPermissionKeys: string[];
}

export async function fetchRbac(): Promise<RbacPayload> {
  if (USE_MOCK_RBAC) {
    // 绑定账号数从账号表实时算，避免角色表里存的 accountCount 和账号表对不上。
    const synced = roles.map((role) => ({
      ...role,
      accountCount:
        role.name === 'Admin'
          ? accounts.filter((item) => item.roles.includes('Admin')).length
          : accounts.filter((item) => item.roles.includes(role.name)).length,
    }));
    return mockResolve({ roles: synced, permissionTree, allPermissionKeys });
  }
  return apiJson<RbacPayload>(buildUrl('/api/roles'));
}

export interface RoleInput {
  name: string;
  desc: string;
  perms: string[];
}

export async function createRole(input: RoleInput): Promise<Role> {
  if (USE_MOCK_RBAC) {
    if (!input.name.trim()) throw new Error('角色名不能为空');
    if (roles.some((item) => item.name === input.name)) {
      throw new Error(`角色「${input.name}」已存在`);
    }
    if (input.perms.length === 0) throw new Error('至少勾选一个权限点');
    const created: Role = {
      name: input.name,
      desc: input.desc,
      perms: input.perms,
      builtin: false,
      accountCount: 0,
      updatedAt: new Date().toISOString(),
    };
    roles.push(created);
    return mockResolve(created, 400);
  }
  return apiJson<Role>(buildUrl('/api/roles'), { method: 'POST', body: JSON.stringify(input) });
}

export async function updateRole(name: string, input: RoleInput): Promise<Role> {
  if (USE_MOCK_RBAC) {
    const role = roles.find((item) => item.name === name);
    if (!role) throw new Error(`mock 数据里没有角色「${name}」`);
    if (input.perms.length === 0) throw new Error('至少勾选一个权限点');
    role.desc = input.desc;
    role.perms = input.perms;
    role.updatedAt = new Date().toISOString();
    return mockResolve(role, 400);
  }
  return apiJson<Role>(buildUrl(`/api/roles/${encodeURIComponent(name)}`), {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function deleteRole(name: string): Promise<void> {
  if (USE_MOCK_RBAC) {
    const role = roles.find((item) => item.name === name);
    if (!role) throw new Error(`mock 数据里没有角色「${name}」`);
    if (role.builtin) throw new Error(`内置角色「${name}」不允许删除`);
    const bound = accounts.filter((item) => item.roles.includes(name)).length;
    if (bound > 0) throw new Error(`仍有 ${bound} 个账号绑定该角色，请先解绑`);
    roles.splice(roles.indexOf(role), 1);
    return mockResolve(undefined, 300);
  }
  return apiJson<void>(buildUrl(`/api/roles/${encodeURIComponent(name)}`), { method: 'DELETE' });
}
