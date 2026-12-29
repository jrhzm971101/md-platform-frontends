import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import TurnChangesEntry from './TurnChangesEntry.vue';

const getWorkspaceCodeChanges = vi.hoisted(() => vi.fn());
vi.mock('@/api/controlplane', () => ({ getWorkspaceCodeChanges }));
vi.mock('./CodeChangesViewer.vue', () => ({
  default: { name: 'CodeChangesViewer', template: '<div class="viewer-stub" />' },
}));

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly callback: IntersectionObserverCallback;
  disconnected = false;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(): void {}
  disconnect(): void { this.disconnected = true; }
  unobserve(): void {}
  takeRecords(): IntersectionObserverEntry[] { return []; }
  root = null;
  rootMargin = '';
  thresholds = [];
}

function mountEntry() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return mount(TurnChangesEntry, {
    props: {
      agentName: 'e2_teroubleshooting_agent',
      userId: 'admin',
      sessionId: 'session-1',
      runId: 'run-1',
      enabled: true,
    },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: client }]],
      stubs: { ElDrawer: { template: '<div><slot /></div>' } },
    },
  });
}

describe('TurnChangesEntry 按需查询', () => {
  afterEach(() => {
    FakeIntersectionObserver.instances = [];
    getWorkspaceCodeChanges.mockReset();
    vi.unstubAllGlobals();
  });

  it('历史消息在视口外不请求工作区，进入附近后才加载改动摘要', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    getWorkspaceCodeChanges.mockResolvedValue({
      repos: [{
        name: 'repo',
        path: 'code/repo',
        files: [{ path: 'README.md', additions: 2, deletions: 1 }],
      }],
    });
    const wrapper = mountEntry();
    try {
      await flushPromises();
      expect(getWorkspaceCodeChanges).not.toHaveBeenCalled();
      expect(wrapper.find('.turn-changes').exists()).toBe(false);

      const observer = FakeIntersectionObserver.instances[0];
      observer.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      );
      await flushPromises();
      await flushPromises();

      expect(observer.disconnected).toBe(true);
      expect(getWorkspaceCodeChanges).toHaveBeenCalledTimes(1);
      expect(getWorkspaceCodeChanges).toHaveBeenCalledWith(
        'e2_teroubleshooting_agent', 'admin', 'session-1', 'run-1');
      expect(wrapper.find('.turn-changes').exists()).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });
});
