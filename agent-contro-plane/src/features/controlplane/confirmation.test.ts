import { beforeEach, describe, expect, it, vi } from 'vitest';

const messageBox = vi.hoisted(() => ({
  confirm: vi.fn(),
  prompt: vi.fn(),
  alert: vi.fn(),
}));

vi.mock('element-plus', () => ({
  ElMessageBox: messageBox,
}));

import { alertAction, confirmAction, promptAction } from './confirmation';

describe('统一确认弹窗', () => {
  beforeEach(() => {
    messageBox.confirm.mockReset();
    messageBox.prompt.mockReset();
    messageBox.alert.mockReset();
  });

  it('危险确认使用统一结构、危险按钮和默认聚焦取消', async () => {
    messageBox.confirm.mockResolvedValue('confirm');

    const ok = await confirmAction({
      title: '删除会话',
      message: '永久删除会话「排查记录」？',
      detail: '删除后不可恢复。',
      confirmText: '永久删除',
      tone: 'danger',
    });

    expect(ok).toBe(true);
    expect(messageBox.confirm).toHaveBeenCalledTimes(1);
    const options = messageBox.confirm.mock.calls[0][2];
    expect(options.customClass).toContain('md-dialog--danger');
    expect(options.confirmButtonType).toBe('danger');
    expect(options.autofocus).toBe(false);
    expect(options.closeOnClickModal).toBe(false);
  });

  it('取消确认返回 false，输入弹窗区分取消与保存', async () => {
    messageBox.confirm.mockRejectedValue('cancel');
    messageBox.prompt.mockResolvedValue({ value: '新的会话名称' });

    await expect(confirmAction({ title: '归档会话', message: '确认归档？' })).resolves.toBe(false);
    await expect(promptAction({
      title: '重命名会话',
      description: '输入新的名称。',
      validate: (value) => Boolean(value.trim()) || '名称不能为空',
    })).resolves.toBe('新的会话名称');
    expect(messageBox.prompt.mock.calls[0][2].customClass).toContain('md-dialog--prompt');
  });

  it('提示弹窗使用统一列表样式', async () => {
    messageBox.alert.mockResolvedValue('confirm');

    await alertAction({
      title: '迁移提示',
      message: '迁移已完成，需要注意以下内容：',
      items: ['已跳过空目录'],
      tone: 'warning',
    });

    const options = messageBox.alert.mock.calls[0][2];
    expect(options.customClass).toContain('md-dialog--alert');
    expect(options.confirmButtonType).toBe('warning');
  });
});
