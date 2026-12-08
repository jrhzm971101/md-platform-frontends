import { describe, expect, it } from 'vitest';
import { defineComponent, h, KeepAlive, nextTick, ref, type Ref } from 'vue';
import { mount } from '@vue/test-utils';
import { usePageActive } from './usePageActive';

describe('usePageActive', () => {
  it('keep-alive 页面切走时变为非激活，切回后恢复', async () => {
    let active: Ref<boolean> | null = null;
    const Child = defineComponent({
      setup() {
        active = usePageActive();
        return () => h('span');
      },
    });
    const show = ref(true);
    const Parent = defineComponent({
      setup() {
        return () =>
          h(KeepAlive, null, {
            default: () => (show.value ? h(Child) : null),
          });
      },
    });

    const wrapper = mount(Parent);
    expect(active!.value).toBe(true);

    show.value = false;
    await nextTick();
    expect(active!.value).toBe(false);

    show.value = true;
    await nextTick();
    expect(active!.value).toBe(true);
    wrapper.unmount();
  });
});
