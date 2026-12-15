import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import ChatComposer from './ChatComposer.vue';

function pasteEvent(items: DataTransferItem[], files: File[] = []): ClipboardEvent {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: { items, files },
  });
  return event;
}

describe('ChatComposer 粘贴图片', () => {
  it('从剪贴板读取图片并交给上层添加附件', () => {
    const image = new File(['image'], 'clipboard.png', { type: 'image/png' });
    const wrapper = mount(ChatComposer, {
      props: { modelValue: '', sending: false, sendable: true },
    });
    const event = pasteEvent([
      {
        kind: 'file',
        type: 'image/png',
        getAsFile: () => image,
      } as DataTransferItem,
    ], [image]);

    wrapper.find('textarea').element.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(wrapper.emitted('add-files')?.[0]?.[0]).toEqual([image]);
  });

  it('普通文本粘贴保持输入框默认行为', () => {
    const wrapper = mount(ChatComposer, {
      props: { modelValue: '', sending: false, sendable: true },
    });
    const event = pasteEvent([
      {
        kind: 'string',
        type: 'text/plain',
        getAsFile: () => null,
      } as DataTransferItem,
    ]);

    wrapper.find('textarea').element.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(wrapper.emitted('add-files')).toBeUndefined();
  });

  it('发送期间忽略图片粘贴', () => {
    const image = new File(['image'], 'clipboard.png', { type: 'image/png' });
    const wrapper = mount(ChatComposer, {
      props: { modelValue: '', sending: true, sendable: false },
    });
    const event = pasteEvent([
      {
        kind: 'file',
        type: 'image/png',
        getAsFile: () => image,
      } as DataTransferItem,
    ]);

    wrapper.find('textarea').element.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(wrapper.emitted('add-files')).toBeUndefined();
  });
});
