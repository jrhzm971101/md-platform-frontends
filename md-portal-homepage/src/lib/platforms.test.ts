import { describe, expect, it } from 'vitest';
import {
  PLATFORMS,
  accentVars,
  deniedPlatforms,
  platformsFor,
  providerLabel,
  roleLabel,
} from './platforms';
import type { PortalUser } from '@/api/types';

const user = (role: string, platforms: string[]): PortalUser => ({
  userId: '1',
  username: 'u',
  role,
  platforms,
});

describe('PLATFORMS 目录', () => {
  it('平台编码唯一（编码就是 JWT 里的 platforms claim，重复会串台）', () => {
    const codes = PLATFORMS.map((item) => item.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toEqual(['data', 'agent', 'study', 'personnel']);
  });

  it('每个平台都有跳转地址、描述和能力点', () => {
    for (const item of PLATFORMS) {
      expect(item.url).toBeTruthy();
      expect(item.desc).toBeTruthy();
      expect(item.caps.length).toBeGreaterThan(0);
    }
  });
});

describe('platformsFor', () => {
  it('SUPER_ADMIN 跨平台，直接给全量', () => {
    expect(platformsFor(user('SUPER_ADMIN', []))).toHaveLength(PLATFORMS.length);
  });

  it('普通角色拿 platforms claim 内平台，并始终可见纯前端学习平台', () => {
    const allowed = platformsFor(user('ADMIN', ['data', 'agent']));
    expect(allowed.map((item) => item.code)).toEqual(['data', 'agent', 'study']);
  });

  it('未登录（没有用户）时返回空', () => {
    expect(platformsFor(null)).toEqual([]);
  });

  it('claim 里有平台目录之外的陌生编码时静默跳过，不会渲染出点不动的卡片', () => {
    const allowed = platformsFor(user('ADMIN', ['data', '不存在的平台']));
    expect(allowed.map((item) => item.code)).toEqual(['data', 'study']);
  });

  it('platforms 字段缺失时不会抛异常', () => {
    expect(
      platformsFor({
        userId: '1',
        username: 'u',
        role: 'ADMIN',
        platforms: undefined as unknown as string[],
      }).map((item) => item.code),
    ).toEqual(['study']);
  });
});

describe('deniedPlatforms', () => {
  it('与 platformsFor 互补：两张表加起来正好是全量', () => {
    const current = user('ADMIN', ['data', 'agent']);
    const codes = [...platformsFor(current), ...deniedPlatforms(current)].map((item) => item.code).sort();
    expect(codes).toEqual(PLATFORMS.map((item) => item.code).sort());
  });

  it('SUPER_ADMIN 没有被拒的平台', () => {
    expect(deniedPlatforms(user('SUPER_ADMIN', []))).toEqual([]);
  });

  it('只授权了一个平台时，另外两个进未授权列表', () => {
    const denied = deniedPlatforms(user('VIEWER', ['data']));
    expect(denied.map((item) => item.code)).toEqual(['agent', 'personnel']);
  });

  it('学习平台不依赖 IAM 授权，不会出现在未授权列表', () => {
    const denied = deniedPlatforms(user('VIEWER', []));
    expect(denied.some((item) => item.code === 'study')).toBe(false);
    expect(platformsFor(user('VIEWER', [])).map((item) => item.code)).toEqual(['study']);
  });

  it('未登录时没有被拒的平台（登录页不该出现灰卡）', () => {
    expect(deniedPlatforms(null)).toEqual([]);
  });
});

describe('accentVars', () => {
  it('把强调色映射成三个 CSS 变量，组件里直接内联绑定', () => {
    expect(accentVars('pri')).toEqual({
      '--acc': 'var(--pri)',
      '--acc-bg': 'var(--pri-bg)',
      '--acc-line': 'var(--pri-line)',
    });
    expect(accentVars('tl')['--acc']).toBe('var(--tl)');
  });
});

describe('词表兜底', () => {
  it('已知角色 / 登录方式翻中文', () => {
    expect(roleLabel('SUPER_ADMIN')).toBe('超级管理员');
    expect(roleLabel('ADMIN')).toBe('平台管理员');
    expect(roleLabel('VIEWER')).toBe('只读');
    expect(providerLabel('local')).toBe('账号密码');
    expect(providerLabel('feishu')).toBe('飞书扫码');
  });

  it('未知值原样显示，不显示成空白（多一个角色词表不齐是常事）', () => {
    expect(roleLabel('AUDITOR')).toBe('AUDITOR');
    expect(providerLabel('wecom')).toBe('企微扫码');
    expect(providerLabel('新方式')).toBe('新方式');
  });

  it('登录方式缺省时按账号密码显示', () => {
    expect(providerLabel(undefined)).toBe('账号密码');
  });
});
