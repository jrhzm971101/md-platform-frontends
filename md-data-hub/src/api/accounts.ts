import { apiJson, buildUrl } from '@/lib/apiClient';
import { accounts } from './mock/dataset';
import { USE_MOCK_RBAC, mockResolve } from './mock/runtime';
import type { Account } from './types';

export async function fetchAccounts(): Promise<Account[]> {
  if (USE_MOCK_RBAC) return mockResolve(accounts);
  return apiJson<Account[]>(buildUrl('/api/accounts'));
}

export interface AccountInput {
  login: string;
  name: string;
  email: string;
  roles: string[];
}

export async function createAccount(input: AccountInput): Promise<Account> {
  if (USE_MOCK_RBAC) {
    if (accounts.some((item) => item.login === input.login)) {
      throw new Error(`登录名「${input.login}」已存在`);
    }
    if (input.roles.length === 0) throw new Error('至少绑定一个角色');
    const created: Account = {
      ...input,
      status: 'ACTIVE',
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
    };
    accounts.push(created);
    return mockResolve(created, 400);
  }
  return apiJson<Account>(buildUrl('/api/accounts'), { method: 'POST', body: JSON.stringify(input) });
}

export async function updateAccount(login: string, input: AccountInput): Promise<Account> {
  if (USE_MOCK_RBAC) {
    const account = accounts.find((item) => item.login === login);
    if (!account) throw new Error(`mock 数据里没有账号 ${login}`);
    if (input.roles.length === 0) throw new Error('至少绑定一个角色');
    Object.assign(account, input);
    return mockResolve(account, 400);
  }
  return apiJson<Account>(buildUrl(`/api/accounts/${encodeURIComponent(login)}`), {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function toggleAccount(login: string, status: Account['status']): Promise<Account> {
  if (USE_MOCK_RBAC) {
    const account = accounts.find((item) => item.login === login);
    if (!account) throw new Error(`mock 数据里没有账号 ${login}`);
    if (login === 'tanghu' && status === 'DISABLED') {
      throw new Error('不能停用当前登录账号，请先用其他管理员账号操作');
    }
    account.status = status;
    return mockResolve(account, 200);
  }
  return apiJson<Account>(buildUrl(`/api/accounts/${encodeURIComponent(login)}/status`), {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function deleteAccounts(logins: string[]): Promise<number> {
  if (USE_MOCK_RBAC) {
    if (logins.includes('tanghu')) throw new Error('不能删除当前登录账号');
    let removed = 0;
    for (const login of logins) {
      const index = accounts.findIndex((item) => item.login === login);
      if (index < 0) continue;
      accounts.splice(index, 1);
      removed += 1;
    }
    return mockResolve(removed, 400);
  }
  return apiJson<number>(buildUrl('/api/accounts/batch-delete'), {
    method: 'POST',
    body: JSON.stringify({ logins }),
  });
}
