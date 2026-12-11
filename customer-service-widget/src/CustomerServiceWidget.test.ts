import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CustomerServiceWidget from './CustomerServiceWidget.vue';

const answerResponse = (answer: string) => new Response(JSON.stringify({
  answer,
  sessionId: 'session-1',
  agentId: 'rag_agent',
  sources: [
    {
      chunkId: 'chunk-1',
      documentId: 'doc-1',
      title: '员工手册',
      content: '测试引用内容',
      summary: '测试引用',
      sourceUrl: 'https://wiki.example.com/1',
      channel: 'wiki',
      docType: 'wiki',
      spaceKey: 'HR',
      score: 0.9,
    },
  ],
}), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
});

describe('CustomerServiceWidget', () => {
  const storageKey = 'md.customer-service-widget:v1:alice';
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('md.token', 'token-1');
    localStorage.setItem('md.refresh', 'refresh-1');
    localStorage.setItem('md.user', JSON.stringify({ username: 'alice' }));
    fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        sessionId?: string;
      };
      return answerResponse(body.sessionId ? '第二轮回答 [1]' : '第一轮回答 [1]');
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it('第二次提问复用智能体会话并保存当前浏览器会话历史', async () => {
    const wrapper = mount(CustomerServiceWidget, {
      props: { agentId: 'rag_agent', platformName: '统一门户' },
      global: {
        stubs: {
          teleport: true,
          transition: false,
        },
      },
    });

    try {
      await wrapper.find('.cs-launcher').trigger('click');
      const input = wrapper.find('textarea');
      await input.setValue('第一个问题');
      await wrapper.find('.cs-composer').trigger('submit');
      await flushPromises();

      expect(wrapper.text()).toContain('第一轮回答');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const firstInit = fetchMock.mock.calls[0][1] as RequestInit;
      expect(new Headers(firstInit.headers).get('Authorization')).toBe('Bearer token-1');
      const firstBody = JSON.parse(String(firstInit.body)) as Record<string, unknown>;
      expect(firstBody).toMatchObject({
        query: '第一个问题',
        mode: 'AGENT',
        agentId: 'rag_agent',
      });
      expect(firstBody.sessionId).toBeUndefined();

      await input.setValue('第二个问题');
      await wrapper.find('.cs-composer').trigger('submit');
      await flushPromises();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      const secondBody = JSON.parse(
        String((fetchMock.mock.calls[1][1] as RequestInit).body),
      ) as Record<string, unknown>;
      expect(secondBody.sessionId).toBe('session-1');
      expect(wrapper.text()).toContain('第二轮回答');

      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? '{}') as {
        sessionId?: string;
        messages?: unknown[];
      };
      expect(saved.sessionId).toBe('session-1');
      expect(saved.messages?.length).toBeGreaterThanOrEqual(5);
      expect(localStorage.getItem(`md.customer-service-widget:v1:alice`)).toBeNull();
    } finally {
      wrapper.unmount();
    }
  });

  it('401 时先换票并重放原请求，用户无需离开当前页面', async () => {
    let answerAttempts = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/auth/refresh')) {
        return new Response(JSON.stringify({
          code: 0,
          data: { token: 'token-2', refreshToken: 'refresh-2' },
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      answerAttempts += 1;
      if (answerAttempts === 1) {
        return new Response(JSON.stringify({ error: 'expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token-2');
      return answerResponse('换票后的回答');
    });

    const wrapper = mount(CustomerServiceWidget, {
      props: { agentId: 'rag_agent' },
      global: {
        stubs: {
          teleport: true,
          transition: false,
        },
      },
    });

    try {
      await wrapper.find('.cs-launcher').trigger('click');
      await wrapper.find('textarea').setValue('过期后的问题');
      await wrapper.find('.cs-composer').trigger('submit');
      await flushPromises();

      expect(answerAttempts).toBe(2);
      expect(wrapper.text()).toContain('换票后的回答');
      expect(localStorage.getItem('md.token')).toBe('token-2');
      expect(localStorage.getItem('md.refresh')).toBe('refresh-2');
    } finally {
      wrapper.unmount();
    }
  });

  it('失败重试复用原问题，不重复插入用户消息', async () => {
    let answerAttempts = 0;
    fetchMock.mockImplementation(async () => {
      answerAttempts += 1;
      if (answerAttempts === 1) {
        return new Response(JSON.stringify({ error: '服务暂时不可用' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return answerResponse('重试后的回答 [1]');
    });

    const wrapper = mount(CustomerServiceWidget, {
      props: { agentId: 'rag_agent' },
      global: {
        stubs: {
          teleport: true,
          transition: false,
        },
      },
    });

    try {
      await wrapper.find('.cs-launcher').trigger('click');
      await wrapper.find('textarea').setValue('需要重试的问题');
      await wrapper.find('.cs-composer').trigger('submit');
      await flushPromises();

      expect(wrapper.text()).toContain('服务暂时不可用');
      expect(wrapper.findAll('.cs-message.user')).toHaveLength(1);

      await wrapper.find('.cs-retry').trigger('click');
      await flushPromises();

      expect(answerAttempts).toBe(2);
      expect(wrapper.findAll('.cs-message.user')).toHaveLength(1);
      expect(wrapper.text()).toContain('重试后的回答');
      expect(wrapper.find('.cs-retry').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('停止回答后保留原问题并允许重试', async () => {
    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true },
        );
      }),
    );

    const wrapper = mount(CustomerServiceWidget, {
      props: { agentId: 'rag_agent' },
      global: {
        stubs: {
          teleport: true,
          transition: false,
        },
      },
    });

    try {
      await wrapper.find('.cs-launcher').trigger('click');
      await wrapper.find('textarea').setValue('这个问题需要停止');
      await wrapper.find('.cs-composer').trigger('submit');
      await flushPromises();

      await wrapper.find('.cs-stop').trigger('click');
      await flushPromises();

      expect(wrapper.text()).toContain('已停止本次回答');
      expect(wrapper.findAll('.cs-message.user')).toHaveLength(1);
      expect(wrapper.find('.cs-retry').exists()).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it('引用可展开并使用安全的新窗口属性打开来源', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const wrapper = mount(CustomerServiceWidget, {
      props: { agentId: 'rag_agent' },
      global: {
        stubs: {
          teleport: true,
          transition: false,
        },
      },
    });

    try {
      await wrapper.find('.cs-launcher').trigger('click');
      await wrapper.find('textarea').setValue('带引用的问题');
      await wrapper.find('.cs-composer').trigger('submit');
      await flushPromises();

      expect(wrapper.find('.cs-sources').exists()).toBe(true);
      expect(wrapper.text()).toContain('查看 1 条引用');
      await wrapper.find('.cs-sources__list button').trigger('click');

      expect(openSpy).toHaveBeenCalledWith(
        'https://wiki.example.com/1',
        '_blank',
        'noopener,noreferrer',
      );
    } finally {
      wrapper.unmount();
      openSpy.mockRestore();
    }
  });

  it('智能体列表临时失败后，重试会重新加载并继续回答', async () => {
    let optionAttempts = 0;
    let answerAttempts = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/agents/options')) {
        optionAttempts += 1;
        if (optionAttempts === 1) {
          return new Response(JSON.stringify({ error: '智能体列表暂时不可用' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([
          {
            agentName: 'rag_agent',
            displayName: '知识库客服',
            agentType: 'AGENT',
            loaded: true,
          },
        ]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      answerAttempts += 1;
      return answerResponse(`自动选择智能体后的回答 ${answerAttempts}`);
    });

    const wrapper = mount(CustomerServiceWidget, {
      global: {
        stubs: {
          teleport: true,
          transition: false,
        },
      },
    });

    try {
      await wrapper.find('.cs-launcher').trigger('click');
      await wrapper.find('textarea').setValue('自动选择智能体');
      await wrapper.find('.cs-composer').trigger('submit');
      await flushPromises();

      expect(wrapper.text()).toContain('智能体列表暂时不可用');
      await wrapper.find('.cs-retry').trigger('click');
      await flushPromises();

      expect(optionAttempts).toBe(2);
      expect(answerAttempts).toBe(1);
      expect(wrapper.text()).toContain('自动选择智能体后的回答');
    } finally {
      wrapper.unmount();
    }
  });

  it('刷新票也失效时清理登录票和客服记录并回到登录页', async () => {
    window.history.replaceState(
      {},
      '',
      '/agent/knowledge/assistant?tab=sources#answer-3',
    );
    sessionStorage.setItem(storageKey, '{"messages":[]}');
    localStorage.setItem('md.customer-service-widget:v1:legacy', '{"messages":[]}');
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      return new Response(JSON.stringify({ error: 'unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
        statusText: url.endsWith('/api/auth/refresh') ? 'Refresh expired' : 'Unauthorized',
      });
    });
    const wrapper = mount(CustomerServiceWidget, {
      props: { agentId: 'rag_agent' },
      global: {
        stubs: {
          teleport: true,
          transition: false,
        },
      },
    });

    try {
      await wrapper.find('.cs-launcher').trigger('click');
      await wrapper.find('textarea').setValue('会话已经失效');
      await wrapper.find('.cs-composer').trigger('submit');
      await flushPromises();

      expect(localStorage.getItem('md.token')).toBeNull();
      expect(localStorage.getItem('md.refresh')).toBeNull();
      expect(localStorage.getItem('md.user')).toBeNull();
      expect(sessionStorage.getItem(storageKey)).toBeNull();
      expect(localStorage.getItem('md.customer-service-widget:v1:legacy')).toBeNull();
    } finally {
      wrapper.unmount();
    }
  });
});
