import { beforeEach, describe, expect, it } from 'vitest';

import {
  PLATFORM_PERMISSION_WILDCARD,
  isToolApprover,
  portalLoginUrl,
  readCurrentUserId,
  readCurrentUsername,
  readPlatformPermissions,
} from '@/lib/auth';

function jwt(claims: Record<string, unknown>): string {
  const payload = btoa(JSON.stringify(claims))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `header.${payload}.signature`;
}

describe('平台菜单权限', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('SUPER_ADMIN 即使没有显式权限码也获得菜单通配权限', () => {
    localStorage.setItem('md.token', jwt({
      role: 'SUPER_ADMIN',
      platform_permissions: {},
    }));

    expect(readPlatformPermissions()).toEqual(
      new Set([PLATFORM_PERMISSION_WILDCARD]),
    );
  });

  it('普通用户严格读取 agent 平台权限码', () => {
    localStorage.setItem('md.token', jwt({
      role: 'VIEWER',
      platform_permissions: { agent: ['agent:use', 'approval:review'] },
    }));

    expect(readPlatformPermissions()).toEqual(
      new Set(['agent:use', 'approval:review']),
    );
  });

  it('当前 JWT 身份优先于可能残留的门户用户快照', () => {
    localStorage.setItem('md.user', JSON.stringify({ username: 'admin' }));
    localStorage.setItem('md.token', jwt({ preferred_username: 'liuwei' }));

    expect(readCurrentUsername()).toBe('liuwei');
  });

  it('管理员、平台管理员和显式审批权限可以处理工具审批', () => {
    localStorage.setItem('md.token', jwt({ role: 'ADMIN', platform_permissions: {} }));
    expect(isToolApprover()).toBe(true);

    localStorage.setItem('md.token', jwt({
      role: 'VIEWER',
      platform_permissions: { agent: ['agent:use', 'agent:manage'] },
    }));
    expect(isToolApprover()).toBe(true);

    localStorage.setItem('md.token', jwt({
      role: 'VIEWER',
      platform_permissions: { agent: ['agent:use', 'approval:review'] },
    }));
    expect(isToolApprover()).toBe(true);
  });

  it('只有 agent:use 的普通用户不能自行处理管理员审批工单', () => {
    localStorage.setItem('md.token', jwt({
      role: 'VIEWER',
      platform_permissions: { agent: ['agent:use'] },
    }));

    expect(isToolApprover()).toBe(false);
  });

  it('JWT 缺少 preferred_username 时回退到门户用户快照', () => {
    localStorage.setItem('md.user', JSON.stringify({ username: 'alice' }));
    localStorage.setItem('md.token', jwt({ sub: '11' }));

    expect(readCurrentUsername()).toBe('alice');
  });

  it('知识库维护归属读取 JWT subject，而不是展示用户名', () => {
    localStorage.setItem('md.token', jwt({
      sub: '42',
      preferred_username: 'alice',
      role: 'USER',
    }));

    expect(readCurrentUserId()).toBe('42');
    expect(readCurrentUsername()).toBe('alice');
  });
});

describe('登录回跳地址', () => {
  it('从子平台回到统一登录并保留当前页面', () => {
    expect(
      portalLoginUrl('https://console.example.com/agent/traces/run-1?tab=tree#node', '/'),
    ).toBe(
      'https://console.example.com/login?redirect=%2Fagent%2Ftraces%2Frun-1%3Ftab%3Dtree%23node',
    );
  });
});
