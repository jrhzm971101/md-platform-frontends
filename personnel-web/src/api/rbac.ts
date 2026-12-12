import { apiJson } from './http';
import type {
  AccessView,
  PermissionUpsert,
  PermissionView,
  PlatformCode,
  RoleUpsert,
  RoleView,
  UserRow,
} from './types';

function jsonBody(value: unknown): RequestInit {
  return {
    method: 'POST',
    body: JSON.stringify(value),
  };
}

export const rbacApi = {
  listUsers(): Promise<UserRow[]> {
    return apiJson<UserRow[]>('/user/users');
  },

  createUser(input: {
    username: string;
    password: string;
    displayName: string;
    role: string;
  }): Promise<void> {
    return apiJson<void>('/user/users', jsonBody(input));
  },

  updateUser(
    userId: number,
    input: { displayName: string; status: number },
  ): Promise<UserRow> {
    return apiJson<UserRow>(`/user/users/${userId}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  resetPassword(userId: number, password: string): Promise<void> {
    return apiJson<void>(`/user/users/${userId}/password`, {
      method: 'PUT',
      body: JSON.stringify({ password }),
    });
  },

  deleteUser(userId: number): Promise<void> {
    return apiJson<void>(`/user/users/${userId}`, {
      method: 'DELETE',
    });
  },

  userAccess(userId: number, platform?: PlatformCode): Promise<AccessView> {
    const query = platform ? `?platform=${encodeURIComponent(platform)}` : '';
    return apiJson<AccessView>(`/iam/users/${userId}/access${query}`);
  },

  grantMembership(
    userId: number,
    platform: PlatformCode,
    roleCodes: string[],
  ): Promise<void> {
    return apiJson<void>(
      `/user/users/${userId}/membership`,
      jsonBody({ platform, roleCodes }),
    );
  },

  removeMembership(userId: number, platform: PlatformCode): Promise<void> {
    return apiJson<void>(`/user/users/${userId}/membership/${platform}`, {
      method: 'DELETE',
    });
  },

  setMemberRoles(
    userId: number,
    platform: PlatformCode,
    roleCodes: string[],
  ): Promise<AccessView> {
    return apiJson<AccessView>(`/iam/members/${userId}/roles`, {
      method: 'PUT',
      body: JSON.stringify({ platform, roleCodes }),
    });
  },

  listRoles(platform: PlatformCode): Promise<RoleView[]> {
    return apiJson<RoleView[]>(`/iam/roles?platform=${platform}`);
  },

  createRole(input: RoleUpsert): Promise<RoleView> {
    return apiJson<RoleView>('/iam/roles', jsonBody(input));
  },

  updateRole(roleId: number, input: RoleUpsert): Promise<RoleView> {
    return apiJson<RoleView>(`/iam/roles/${roleId}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  setRolePermissions(roleId: number, permissionIds: number[]): Promise<RoleView> {
    return apiJson<RoleView>(`/iam/roles/${roleId}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ permissionIds }),
    });
  },

  deleteRole(roleId: number): Promise<void> {
    return apiJson<void>(`/iam/roles/${roleId}`, { method: 'DELETE' });
  },

  listPermissions(platform: PlatformCode): Promise<PermissionView[]> {
    return apiJson<PermissionView[]>(`/iam/permissions?platform=${platform}`);
  },

  createPermission(input: PermissionUpsert): Promise<PermissionView> {
    return apiJson<PermissionView>('/iam/permissions', jsonBody(input));
  },

  updatePermission(
    permissionId: number,
    input: PermissionUpsert,
  ): Promise<PermissionView> {
    return apiJson<PermissionView>(`/iam/permissions/${permissionId}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  deletePermission(permissionId: number): Promise<void> {
    return apiJson<void>(`/iam/permissions/${permissionId}`, {
      method: 'DELETE',
    });
  },
};
