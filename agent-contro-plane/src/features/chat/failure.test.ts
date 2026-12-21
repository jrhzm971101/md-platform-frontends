import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/apiClient';
import { permissionErrorMessage, userFacingErrorMessage } from '@/lib/userFacingError';
import { chatFailureFromCause, chatFailureFromFrame } from './failure';

const RAW_DENIED = 'data:{"error":"没有资源访问权限: AGENT/nine_data_agent",'
  + '"code":"RESOURCE_ACCESS_DENIED",'
  + '"detail":{"resourceKey":"nine_data_agent","resourceType":"AGENT"}}';

describe('对话失败归一化', () => {
  it('从 SSE 包装的 403 文本中恢复权限信息', () => {
    const failure = chatFailureFromCause(new ApiError(RAW_DENIED, 403, null));

    expect(failure).toEqual({
      kind: 'permission_denied',
      message: '没有资源访问权限: AGENT/nine_data_agent',
      code: 'RESOURCE_ACCESS_DENIED',
      resourceType: 'AGENT',
      resourceKey: 'nine_data_agent',
    });
  });

  it('从 ApiError.detail 的结构化响应中恢复权限信息', () => {
    const detail = {
      error: '没有资源访问权限: AGENT/nine_data_agent',
      code: 'RESOURCE_ACCESS_DENIED',
      detail: { resourceKey: 'nine_data_agent', resourceType: 'AGENT' },
    };
    const failure = chatFailureFromCause(
      new ApiError('没有资源访问权限: AGENT/nine_data_agent', 403, detail),
    );

    expect(failure.kind).toBe('permission_denied');
    expect(failure.resourceType).toBe('AGENT');
    expect(failure.resourceKey).toBe('nine_data_agent');
  });

  it('从已建立流的 error 帧中恢复权限信息', () => {
    const failure = chatFailureFromFrame({ message: RAW_DENIED });

    expect(failure.kind).toBe('permission_denied');
    expect(failure.resourceKey).toBe('nine_data_agent');
    expect(failure.message).not.toContain('data:');
  });

  it('普通网络错误保持原样，归入通用错误', () => {
    expect(chatFailureFromCause(new TypeError('Failed to fetch'))).toEqual({
      kind: 'generic',
      message: 'Failed to fetch',
    });
  });

  it('权限错误转换成业务语言，不把资源键弹到页面上', () => {
    const failure = chatFailureFromCause(new ApiError(RAW_DENIED, 403, null));

    expect(permissionErrorMessage(failure))
      .toBe('当前账号没有访问该智能体的权限，请联系管理员开通后再试。');
    expect(userFacingErrorMessage(new ApiError(RAW_DENIED, 403, null)))
      .not.toContain('AGENT/nine_data_agent');
  });

  it('平台权限码同样转换，普通业务 403 原因则原样保留', () => {
    const platform = new ApiError(
      '无权限执行该操作（缺少权限：agent:manage）',
      403,
      { error: '无权限执行该操作（缺少权限：agent:manage）', code: 'PLATFORM_PERMISSION_DENIED' },
    );
    const specific = new ApiError('只能删除自己的文档', 403, {
      error: '只能删除自己的文档',
      code: 'ACCESS_DENIED',
    });

    expect(userFacingErrorMessage(platform))
      .toBe('当前账号没有执行该操作的权限，请联系管理员开通后再试。');
    expect(userFacingErrorMessage(specific)).toBe('只能删除自己的文档');
  });
});
