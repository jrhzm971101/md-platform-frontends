import { nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import ElementPlus from 'element-plus';
import { describe, expect, it } from 'vitest';
import TraceTree from './TraceTree.vue';
import type { TraceNode } from '@/features/traces/model';

function node(overrides: Partial<TraceNode>): TraceNode {
  return {
    path: '1',
    depth: 0,
    kind: 'agent',
    label: 'main_agent',
    source: null,
    status: 'ok',
    durationMs: 100,
    tokens: null,
    startedAt: '2026-12-25T00:00:00.000Z',
    open: false,
    key: false,
    children: [],
    eventIds: [],
    ...overrides,
  };
}

describe('TraceTree', () => {
  it('默认展开主 Agent 全部动作，子 Agent 派发保持折叠', async () => {
    const subagent = node({
      path: '1.2',
      depth: 1,
      kind: 'subagent',
      label: '子 agent 派发 · k8s_agent',
      source: 'k8s_agent',
      asyncRunId: 'child-run',
      children: [node({
        path: '1.2.1',
        depth: 2,
        kind: 'tool',
        label: '子 Agent 内部步骤',
        source: 'get_pod',
        summary: '查询 Pod：api-0',
      })],
    });
    const nodes = [node({
      children: [
        node({
          path: '1.1',
          depth: 1,
          kind: 'reasoning',
          label: '模型步骤 #1 · main_agent',
          source: 'deepseek-chat',
        }),
        subagent,
      ],
    })];

    const wrapper = mount(TraceTree, {
      props: { nodes, spanMs: 100 },
      global: { plugins: [ElementPlus] },
    });
    await nextTick();
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    expect(wrapper.text()).toContain('模型步骤 #1 · main_agent');
    expect(wrapper.text()).toContain('子 agent 派发 · k8s_agent');
    expect(wrapper.text()).not.toContain('子 Agent 内部步骤');
  });
});
