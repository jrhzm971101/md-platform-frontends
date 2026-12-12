import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiJson } from './http';
import { rbacApi } from './rbac';

vi.mock('./http', () => ({
  apiJson: vi.fn(),
}));

const apiJsonMock = vi.mocked(apiJson);

describe('personnel RBAC API', () => {
  beforeEach(() => {
    apiJsonMock.mockReset();
    apiJsonMock.mockResolvedValue(null as never);
  });

  it('读取用户全部平台角色时不传平台筛选', async () => {
    await rbacApi.userAccess(7);

    expect(apiJsonMock).toHaveBeenCalledWith('/iam/users/7/access');
  });

  it('保存角色权限时沿用角色所属平台接口', async () => {
    await rbacApi.setRolePermissions(9, [11, 12]);

    expect(apiJsonMock).toHaveBeenCalledWith('/iam/roles/9/permissions', {
      method: 'PUT',
      body: JSON.stringify({ permissionIds: [11, 12] }),
    });
  });
});
