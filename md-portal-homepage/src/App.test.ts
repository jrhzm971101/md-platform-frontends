import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import App from './App.vue';
import { clearSession, setSession } from '@/lib/session';

describe('portal customer service visibility', () => {
  afterEach(() => {
    clearSession();
  });

  it('登录页隐藏客服，已登录页面显示客服', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/login', component: { template: '<div>login</div>' } },
        { path: '/', component: { template: '<div>home</div>' } },
      ],
    });
    setSession('token-1', 'refresh-1', {
      userId: '1',
      username: 'alice',
      role: 'SUPER_ADMIN',
      platforms: ['agent', 'data', 'personnel'],
    });

    await router.push('/login');
    await router.isReady();
    const wrapper = mount(App, {
      global: { plugins: [router] },
    });
    try {
      await flushPromises();
      expect(document.querySelector('.cs-widget')).toBeNull();

      await router.push('/');
      await flushPromises();
      await vi.waitFor(() => {
        expect(document.querySelector('.cs-widget')).not.toBeNull();
      });
    } finally {
      wrapper.unmount();
    }
  });
});
