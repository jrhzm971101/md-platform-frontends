import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import { confirmAction } from './confirmation';

afterEach(() => {
  document.querySelectorAll('.el-overlay').forEach((node) => node.remove());
});

describe('统一确认弹窗 DOM', () => {
  it('渲染标题、主提示、后果说明和危险按钮', async () => {
    const pending = confirmAction({
      title: '删除会话',
      message: '永久删除会话「排查记录」？',
      detail: '删除后不可恢复。',
      confirmText: '永久删除',
      tone: 'danger',
    });
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const dialog = document.querySelector('.md-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector('.el-message-box__title')?.textContent).toContain('删除会话');
    expect(dialog?.querySelector('.ui-confirm__message')?.textContent).toContain('排查记录');
    expect(dialog?.querySelector('.ui-confirm__detail')?.textContent).toContain('不可恢复');

    const confirm = dialog?.querySelector<HTMLButtonElement>('.el-button--danger');
    expect(confirm?.textContent).toContain('永久删除');
    confirm?.click();
    await expect(pending).resolves.toBe(true);
  });
});
