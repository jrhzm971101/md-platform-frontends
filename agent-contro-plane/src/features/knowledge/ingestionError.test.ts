import { describe, expect, it } from 'vitest';

import { friendlyIngestionTaskError } from './ingestionError';

describe('文档入库失败文案', () => {
  it('把旧的 PDFBox 英文异常转换成用户能理解的原因', () => {
    const message = friendlyIngestionTaskError({
      errorMessage: 'Malformed input or input contains unmappable characters: report.pdf',
    });

    expect(message).toBe('无法读取该文件，请确认文件未损坏、未加密且格式受支持');
    expect(message).not.toContain('Malformed');
  });

  it('识别内存不足、加密和超时', () => {
    expect(friendlyIngestionTaskError({ errorMessage: 'OutOfMemoryError: Java heap space' }))
      .toContain('页面过大');
    expect(friendlyIngestionTaskError({ errorMessage: 'encrypted PDF requires password' }))
      .toContain('文件已加密');
    expect(friendlyIngestionTaskError({ errorMessage: 'request timed out' }))
      .toBe('文档处理超时，请稍后重试');
  });

  it('保留后端新返回的中文原因，未知英文不再直接展示', () => {
    expect(friendlyIngestionTaskError({
      errorMessage: '文件已加密，请上传未加密版本后重试',
    })).toBe('文件已加密，请上传未加密版本后重试');
    expect(friendlyIngestionTaskError({
      errorMessage: 'Unexpected failure from parser',
    })).toBe('文档处理失败，请重新上传后再试；如问题持续，请联系管理员');
  });
});
