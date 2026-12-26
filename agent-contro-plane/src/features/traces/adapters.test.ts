import { describe, expect, it } from 'vitest';
import {
  attachLoadedAsyncChildren,
  describeTraceNode,
  findTraceNode,
  flattenTrace,
  projectRunMeta,
  projectTrace,
  selectKeyTrace,
  traceSpanMs,
} from './adapters';
import { mockRunFallback, mockTraceEvents, mockTraceHistory } from './mockEvents';
import type { TraceEvent, TraceEventType } from './model';

describe('projectTrace', () => {
  it('异步子 Agent 通过 taskId 关联独立 run，展开后保留来源路径', () => {
    const anchor = mockTraceEvents.find((event) => event.kind === 'subagent')!;
    const parentEvents: TraceEvent[] = [
      { ...mockTraceEvents[0], id: 'async-root', seq: 1, path: '1', parentPath: null },
      {
        ...anchor,
        id: 'async-dispatch',
        seq: 2,
        type: 'subagent.dispatched',
        path: '1.1',
        parentPath: '1',
        kind: 'subagent',
        label: '子 agent 派发 · k8s_agent',
        status: 'run',
        payload: undefined,
      },
      {
        ...anchor,
        id: 'async-done',
        seq: 3,
        type: 'subagent.completed',
        path: '1.1',
        parentPath: '1',
        kind: 'subagent',
        label: '子 agent 派发 · k8s_agent',
        status: 'wait',
        payload: {
          output: { taskId: 'task-1', dispatchStatus: 'accepted' },
        },
      },
    ];
    const childEvents: TraceEvent[] = [
      {
        ...mockTraceEvents[0],
        id: 'child-root',
        runId: 'child-run',
        seq: 1,
        path: '1',
        parentPath: null,
        label: 'k8s_agent',
      },
      {
        ...anchor,
        id: 'child-tool',
        runId: 'child-run',
        seq: 2,
        type: 'tool.started',
        path: '1.1',
        parentPath: '1',
        kind: 'tool',
        label: '工具调用 · get_pod',
        status: 'ok',
        payload: undefined,
      },
    ];

    const linked = projectTrace(parentEvents, [{ taskId: 'task-1', runId: 'child-run' }]);
    expect(findTraceNode(linked, '1.1')?.asyncRunId).toBe('child-run');

    const expanded = attachLoadedAsyncChildren(linked, { 'child-run': childEvents });
    const tool = findTraceNode(expanded, '1.1.1');
    expect(tool?.sourceRunId).toBe('child-run');
    expect(tool?.sourcePath).toBe('1.1');
    expect(tool?.label).toBe('工具调用 · get_pod');
  });

  it('控制事件保留为独立节点，不伪装成工具调用', () => {
    const base = mockTraceEvents.find((event) => event.kind === 'tool')!;
    const roots = projectTrace([
      { ...mockTraceEvents[0], id: 'control-root', seq: 1, path: '1', parentPath: null },
      {
        ...base,
        id: 'control',
        seq: 2,
        type: 'control.observed',
        path: '1.1',
        parentPath: '1',
        kind: 'control',
        label: '等待工具确认 · deploy',
        source: 'deploy',
        status: 'ok',
        payload: { output: { state: 'WAITING_CONFIRMATION' } },
        context: { key: true, frameworkEventType: 'REQUIRE_USER_CONFIRM' },
      },
    ]);
    const control = findTraceNode(roots, '1.1')!;
    expect(control.kind).toBe('control');
    expect(control.key).toBe(true);
    expect(describeTraceNode(control, [
      {
        ...base,
        id: 'control',
        seq: 2,
        type: 'control.observed',
        path: '1.1',
        parentPath: '1',
        kind: 'control',
        label: '等待工具确认 · deploy',
        status: 'ok',
        payload: { output: { state: 'WAITING_CONFIRMATION' } },
      },
    ], 1).fields.find((field) => field.key === 'type')?.value).toBe('框架控制事件');
  });

  it('把事件投影成调用树，并保留层级', () => {
    const roots = projectTrace(mockTraceEvents);
    expect(roots).toHaveLength(1);

    const root = roots[0];
    expect(root.label).toBe('workwx_batch_agent');
    expect(root.children.map((child) => child.path)).toEqual(['1.1', '1.2', '1.3', '1.4', '1.5']);

    const batch = findTraceNode(roots, '1.4');
    expect(batch?.children.map((child) => child.path)).toEqual(['1.4.1', '1.4.2', '1.4.3']);
  });

  it('子 Agent 节点按完整子树汇总推理与工具，关键视图只保留派发节点', () => {
    const anchor = mockTraceEvents.find((event) => event.kind === 'subagent')!;
    const events: TraceEvent[] = [
      {
        ...mockTraceEvents[0],
        id: 'sub-root',
        seq: 1,
        path: '1',
        parentPath: null,
      },
      {
        ...anchor,
        id: 'sub-node-started',
        seq: 2,
        type: 'subagent.dispatched',
        path: '1.1',
        parentPath: '1',
        kind: 'subagent',
        label: 'sub · api_fox_harness_agent',
        status: 'run',
        durationMs: null,
      },
      {
        ...anchor,
        id: 'sub-node-completed',
        seq: 3,
        type: 'subagent.completed',
        path: '1.1',
        parentPath: '1',
        kind: 'subagent',
        label: 'sub · api_fox_harness_agent',
        status: 'ok',
        durationMs: 900,
      },
      {
        ...anchor,
        id: 'sub-reasoning-started',
        seq: 4,
        type: 'reasoning.started',
        path: '1.1.1',
        parentPath: '1.1',
        kind: 'reasoning',
        label: 'reasoning #1',
        source: 'deepseek-v4-flash',
        status: 'run',
        durationMs: null,
      },
      {
        ...anchor,
        id: 'sub-reasoning-completed',
        seq: 5,
        type: 'reasoning.completed',
        path: '1.1.1',
        parentPath: '1.1',
        kind: 'reasoning',
        label: 'reasoning #1',
        source: 'deepseek-v4-flash',
        status: 'ok',
        durationMs: 400,
      },
      {
        ...anchor,
        id: 'sub-tool-started',
        seq: 6,
        type: 'tool.started',
        path: '1.1.2',
        parentPath: '1.1',
        kind: 'tool',
        label: '工具调用 · discoverMethods',
        source: '工具',
        status: 'run',
        durationMs: null,
      },
      {
        ...anchor,
        id: 'sub-tool-completed',
        seq: 7,
        type: 'tool.completed',
        path: '1.1.2',
        parentPath: '1.1',
        kind: 'tool',
        label: '工具调用 · discoverMethods',
        source: '工具',
        status: 'ok',
        durationMs: 180,
      },
    ];

    const roots = projectTrace(events);
    const subagent = findTraceNode(roots, '1.1');
    expect(subagent?.subagentSummary).toEqual({
      actionCount: 2,
      reasoningCount: 1,
      toolCount: 1,
      toolNames: ['discoverMethods'],
    });

    const selection = selectKeyTrace(roots);
    expect(findTraceNode(selection.nodes, '1.1')).not.toBeNull();
    expect(findTraceNode(selection.nodes, '1.1.1')).toBeNull();
    expect(findTraceNode(selection.nodes, '1.1.2')).toBeNull();
  });

  it('历史 SUMMARY 汇总只标记为旧统计，不伪造不存在的工具动作', () => {
    const anchor = mockTraceEvents.find((event) => event.kind === 'subagent')!;
    const events: TraceEvent[] = [
      {
        ...mockTraceEvents[0],
        id: 'fold-root',
        seq: 1,
        path: '1',
        parentPath: null,
      },
      {
        ...anchor,
        id: 'fold-subagent-started',
        seq: 2,
        type: 'subagent.dispatched',
        path: '1.1',
        parentPath: '1',
        kind: 'subagent',
        label: '子 agent 派发 · nacos_agent',
        source: 'nacos_agent',
        status: 'ok',
        durationMs: 100,
      },
      {
        ...anchor,
        id: 'fold-reasoning',
        seq: 3,
        type: 'reasoning.started',
        path: '1.1.1',
        parentPath: '1.1',
        kind: 'reasoning',
        label: '第 1 轮推理 · nacos_agent',
        source: 'deepseek-v4-flash',
        status: 'ok',
        durationMs: 50,
      },
      {
        ...anchor,
        id: 'fold-summary-started',
        seq: 4,
        type: 'acting.started',
        path: '1.2',
        parentPath: '1',
        kind: 'acting',
        label: '常规工具调用汇总 · 11 项',
        source: 'e2_teroubleshooting_agent',
        status: 'run',
        durationMs: null,
      },
      {
        ...anchor,
        id: 'fold-summary-completed',
        seq: 5,
        type: 'acting.completed',
        path: '1.2',
        parentPath: '1',
        kind: 'acting',
        label: '常规工具调用汇总 · 11 项',
        source: 'e2_teroubleshooting_agent',
        status: 'ok',
        durationMs: 0,
        payload: {
          input: {
            folded: true,
            toolCount: 11,
            tools: {
              'nacos_agent · get-nacos-config': 8,
              'nacos_agent · get-nacos-config-list': 1,
              'nacos_agent · load_skill_through_path': 1,
              'nacos_agent · list-environment-instances': 1,
              'k8s_agent · get-compute-component-list': 5,
            },
          },
        },
      },
    ];

    const roots = projectTrace(events);
    const nacos = findTraceNode(roots, '1.1');
    const legacy = findTraceNode(roots, '1.2');

    expect(nacos?.subagentSummary).toEqual({
      actionCount: 1,
      reasoningCount: 1,
      toolCount: 0,
      toolNames: [],
    });
    expect(legacy?.legacyAggregate).toBe(true);
    expect(legacy?.label).toContain('历史工具汇总');
    expect(legacy?.summary).toContain('无法恢复真实动作');
    expect(flattenTrace(roots).some((node) => node.source === '汇总还原')).toBe(false);
  });

  it('子 Agent 的全部工具动作来自真实事件，不再依赖工具统计还原', () => {
    const anchor = mockTraceEvents.find((event) => event.kind === 'subagent')!;
    const events: TraceEvent[] = [
      {
        ...mockTraceEvents[0],
        id: 'live-root',
        seq: 1,
        path: '1',
        parentPath: null,
      },
      {
        ...anchor,
        id: 'live-subagent',
        seq: 2,
        type: 'subagent.dispatched',
        path: '1.1',
        parentPath: '1',
        kind: 'subagent',
        label: '子 agent 派发 · nacos_agent',
        source: 'nacos_agent',
        status: 'run',
        durationMs: null,
      },
      {
        ...anchor,
        id: 'live-reasoning',
        seq: 3,
        type: 'reasoning.started',
        path: '1.1.1',
        parentPath: '1.1',
        kind: 'reasoning',
        label: '第 1 轮推理 · nacos_agent',
        source: 'deepseek-v4-flash',
        status: 'ok',
        durationMs: 50,
      },
      {
        ...anchor,
        id: 'live-tool-start',
        seq: 4,
        type: 'tool.started',
        path: '1.1.2',
        parentPath: '1.1',
        kind: 'tool',
        label: '工具调用 · get-nacos-config',
        source: 'get-nacos-config',
        status: 'run',
        durationMs: null,
      },
      {
        ...anchor,
        id: 'live-tool-end',
        seq: 5,
        type: 'tool.completed',
        path: '1.1.2',
        parentPath: '1.1',
        kind: 'tool',
        label: '工具调用 · get-nacos-config',
        source: 'get-nacos-config',
        status: 'ok',
        durationMs: 30,
      },
    ];

    const roots = projectTrace(events);
    const nacos = findTraceNode(roots, '1.1');

    expect(nacos?.subagentSummary).toEqual({
      actionCount: 2,
      reasoningCount: 1,
      toolCount: 1,
      toolNames: ['get-nacos-config'],
    });
    expect(nacos?.children.map((child) => child.path)).toEqual(['1.1.1', '1.1.2']);
    expect(flattenTrace(roots).some((node) => node.source === '汇总还原')).toBe(false);
    const selection = selectKeyTrace(roots);
    expect(findTraceNode(selection.nodes, '1.1')).not.toBeNull();
    expect(findTraceNode(selection.nodes, '1.1.2')).toBeNull();
  });

  it('推理节点不在 trace 上输出摘要，完整内容只在节点详情中可见', () => {
    const anchor = mockTraceEvents.find((event) => event.kind === 'reasoning')!;
    const events: TraceEvent[] = [
      {
        ...mockTraceEvents[0],
        id: 'intent-root',
        seq: 1,
        path: '1',
        parentPath: null,
      },
      {
        ...anchor,
        id: 'intent-started',
        seq: 2,
        type: 'reasoning.started',
        path: '1.1',
        parentPath: '1',
        kind: 'reasoning',
        label: '模型步骤 #3 · e2_teroubleshooting_agent',
        status: 'run',
        durationMs: null,
      },
      {
        ...anchor,
        id: 'intent-completed',
        seq: 3,
        type: 'reasoning.completed',
        path: '1.1',
        parentPath: '1',
        kind: 'reasoning',
        label: '模型步骤 #3 · e2_teroubleshooting_agent',
        status: 'ok',
        durationMs: 1200,
        payload: {
          output: {
            text: '本轮模型结论',
            thinking: 'The workwx v3 TSVs exist. Let me verify the summary and row counts...(+120)',
            plannedTools: ['execute#call_00_'],
          },
        },
      },
    ];

    const roots = projectTrace(events);
    const node = findTraceNode(roots, '1.1')!;
    const detail = describeTraceNode(node, events, traceSpanMs(roots));

    expect(node.summary).toBeUndefined();
    expect(node.label).toContain('模型步骤 #3');
    const byTitle = new Map(detail.sections.map((section) => [section.title, section.json]));
    expect(byTitle.get('思考过程')).toContain('workwx v3 TSVs');
    expect(byTitle.get('模型结论')).toBe('本轮模型结论');
    expect(byTitle.get('计划调用工具')).toBe('1. execute');
    expect(byTitle.has('输出结果')).toBe(false);
  });

  it('工具节点直接展示服务端记录的动作摘要', () => {
    const anchor = mockTraceEvents.find((event) => event.kind === 'tool')!;
    const events: TraceEvent[] = [
      {
        ...mockTraceEvents[0],
        id: 'tool-summary-root',
        seq: 1,
        path: '1',
        parentPath: null,
      },
      {
        ...anchor,
        id: 'tool-summary-started',
        seq: 2,
        type: 'tool.started',
        path: '1.1',
        parentPath: '1',
        kind: 'tool',
        label: '工具调用 · execute · e2_terroubleshooting_agent',
        source: 'execute',
        status: 'run',
        durationMs: null,
        payload: undefined,
      },
      {
        ...anchor,
        id: 'tool-summary-completed',
        seq: 3,
        type: 'tool.completed',
        path: '1.1',
        parentPath: '1',
        kind: 'tool',
        label: '工具调用 · execute · e2_terroubleshooting_agent',
        source: 'execute',
        status: 'ok',
        durationMs: 0,
        payload: {
          input: {
            tool: 'execute',
            actionSummary: '执行命令：ls -la /workspace/uat_sheets',
          },
        },
      },
    ];

    const node = findTraceNode(projectTrace(events), '1.1');

    expect(node?.summary).toBe('执行命令：ls -la /workspace/uat_sheets');
  });

  it('乱序到达的事件不影响树结构', () => {
    const shuffled = [...mockTraceEvents].sort((a, b) => b.seq - a.seq);
    const roots = projectTrace(shuffled);
    expect(findTraceNode(roots, '1.4.1')?.status).toBe('ok');
    expect(findTraceNode(roots, '1.5.1')?.status).toBe('wait');
  });

  it('只有完成事件时不会凭空建节点', () => {
    const roots = projectTrace(mockTraceEvents.filter((event) => event.type === 'reasoning.completed'));
    expect(roots).toEqual([]);
  });

  it('未完成节点标记为 open', () => {
    const roots = projectTrace(mockTraceHistory);
    expect(findTraceNode(roots, '1.4.3')).toBeNull();
    const withLive = projectTrace(mockTraceEvents);
    expect(findTraceNode(withLive, '1.5')?.open).toBe(true);
    expect(findTraceNode(withLive, '1.2')?.open).toBe(false);
  });

  it('已取消的 run.completed 是终态，不再显示为 pending', () => {
    const cancelled = [
      ...mockTraceEvents,
      {
        ...mockTraceEvents[0],
        id: 'cancelled',
        seq: 99,
        type: 'run.completed' as const,
        status: 'wait' as const,
        durationMs: 30_000,
      },
    ];

    expect(findTraceNode(projectTrace(cancelled), '1')?.open).toBe(false);
  });

  /*
   * 后端加一个新事件类型时（比如给模型重试补一条 reasoning.retried），
   * 前端这一刻的 eventPresentation 里还没有它 —— 而 type 是 JSON 里的任意字符串，
   * 反序列化时被直接断言成了联合类型，没有任何校验兜住。
   * 如果 presentEvent 对未知类型返回 undefined，这里会抛
   * "Cannot read properties of undefined (reading 'standalone')"，
   * 表现是整条链路页白屏 —— 恰恰在最需要看链路的时候打不开。
   */
  it('认不出来的事件类型不会让整棵树塌掉', () => {
    const unknown = {
      ...mockTraceEvents[0],
      id: 'unknown-1',
      seq: 9_999,
      path: '1.9',
      type: 'reasoning.retried' as TraceEventType,
    } as TraceEvent;

    const roots = projectTrace([...mockTraceEvents, unknown]);

    // 不抛错，而且这条事件在树里真的占了个位置 —— 悄悄吞掉它比显示成未知更糟
    expect(findTraceNode(roots, '1.9')).not.toBeNull();
  });
});

describe('selectKeyTrace', () => {
  it('关键视图只保留结构性必显节点和后端标记的关键动作', () => {
    const roots = projectTrace(mockTraceEvents);
    const selection = selectKeyTrace(roots);

    expect(findTraceNode(selection.nodes, '1')).not.toBeNull();
    expect(findTraceNode(selection.nodes, '1.4')).not.toBeNull();
    expect(findTraceNode(selection.nodes, '1.5')).not.toBeNull();
    expect(selection.shownCount + selection.hiddenCount)
      .toBe(flattenTrace(roots).length);
    expect(selection.hiddenCount).toBeGreaterThan(0);
  });

  it('普通模型步骤和只读工具只在全部节点展示', () => {
    const tool = mockTraceEvents.find((event) => event.kind === 'tool')!;
    const events: TraceEvent[] = [
      { ...mockTraceEvents[0], id: 'key-root', seq: 1, path: '1', parentPath: null },
      {
        ...tool,
        id: 'key-reasoning',
        seq: 2,
        type: 'reasoning.started',
        path: '1.1',
        parentPath: '1',
        kind: 'reasoning',
        label: '模型步骤 #1',
        status: 'ok',
        context: { key: false },
        payload: undefined,
      },
      {
        ...tool,
        id: 'key-read',
        seq: 3,
        type: 'tool.started',
        path: '1.2',
        parentPath: '1',
        kind: 'tool',
        label: '工具调用 · read_file',
        source: 'read_file',
        status: 'ok',
        context: { key: false },
        payload: undefined,
      },
      {
        ...tool,
        id: 'key-execute',
        seq: 4,
        type: 'tool.started',
        path: '1.3',
        parentPath: '1',
        kind: 'tool',
        label: '工具调用 · execute',
        source: 'execute',
        context: { key: true, actionSummary: '执行命令：mvn test' },
        payload: undefined,
      },
    ];
    const roots = projectTrace(events);
    const selection = selectKeyTrace(roots);

    expect(findTraceNode(selection.nodes, '1.1')).toBeNull();
    expect(findTraceNode(selection.nodes, '1.2')).toBeNull();
    expect(findTraceNode(selection.nodes, '1.3')).not.toBeNull();
    expect(findTraceNode(roots, '1.1')).not.toBeNull();
    expect(findTraceNode(roots, '1.2')).not.toBeNull();
  });
});

describe('describeTraceNode', () => {
  it('带上耗时占比、token 分项与输入输出的原始 JSON', () => {
    const roots = projectTrace(mockTraceEvents);
    const node = findTraceNode(roots, '1.4.1')!;
    const detail = describeTraceNode(node, mockTraceEvents, traceSpanMs(roots));

    expect(detail.fields.find((field) => field.label === '调用类型')?.value).toContain('子 Agent');
    expect(detail.fields.find((field) => field.label === '耗时')?.note).toContain('占比');
    expect(detail.fields.find((field) => field.label === 'Token')?.note).toContain('输入 9,812');
    expect(detail.sections.map((section) => section.title)).toEqual(['输入参数', '输出结果']);
    expect(detail.sections[1].json).toContain('checked');
  });

  it('把模型与上下文指标转换成中文分组字段', () => {
    const roots = projectTrace(mockTraceEvents);
    const node = findTraceNode(roots, '1.4.1')!;
    const event: TraceEvent = {
      ...mockTraceEvents.find((item) => item.path === '1.4.1')!,
      id: 'metric-detail',
      seq: 9_000,
      type: 'reasoning.completed',
      payload: {
        metrics: {
          cachedTokens: 5248,
          contextSource: 'estimate',
          contextPolicyMode: 'CUSTOM',
          contextTokensBefore: 9805,
          contextTokensAfter: 9205,
          contextMemoryFlushMode: 'ALWAYS',
          contextMemoryFlushIntervalMs: 0,
        },
      },
    };
    const detail = describeTraceNode(node, [...mockTraceEvents, event], traceSpanMs(roots));
    const byLabel = new Map(detail.fields.map((field) => [field.label, field]));

    expect(byLabel.get('缓存 Token')?.value).toBe('5,248');
    expect(byLabel.get('上下文统计来源')?.value).toBe('Token 估算');
    expect(byLabel.get('上下文策略')?.value).toBe('自定义');
    expect(byLabel.get('记忆写入模式')?.value).toBe('每次写入');
    expect(byLabel.get('处理前上下文 Token')?.value).toBe('9,805');
    expect(byLabel.get('记忆写入间隔')?.value).toBe('不适用');
    expect(byLabel.get('处理后上下文 Token')?.note).toBe('较处理前减少 600 Token');
    expect(byLabel.has('contextSource')).toBe(false);
  });

  it('把 HARNESS 上下文压缩指标转换成中文分组字段', () => {
    const roots = projectTrace(mockTraceEvents);
    const node = findTraceNode(roots, '1.4.1')!;
    const event: TraceEvent = {
      ...mockTraceEvents.find((item) => item.path === '1.4.1')!,
      id: 'harness-compaction-detail',
      seq: 9_001,
      type: 'reasoning.completed',
      payload: {
        metrics: {
          contextSource: 'harness_compaction',
          contextBudgetTokens: 32_000,
          contextTokensAfter: 12_400,
          contextCountingMethod: 'heuristic',
          contextExact: false,
          contextTransforms: 'history_compaction',
        },
      },
    };
    const detail = describeTraceNode(node, [...mockTraceEvents, event], traceSpanMs(roots));
    const byLabel = new Map(detail.fields.map((field) => [field.label, field]));

    expect(byLabel.get('上下文统计来源')?.value).toBe('HARNESS 框架压缩');
    expect(byLabel.get('上下文预算 Token')?.value).toBe('32,000');
    expect(byLabel.get('处理后上下文 Token')?.value).toBe('12,400');
    expect(byLabel.get('Token 是否为精确值')?.value).toBe('否');
    expect(byLabel.get('上下文处理动作')?.value).toBe('history_compaction');
  });

  it('Skill 资源读取与工具组激活分别展示', () => {
    const base = mockTraceEvents.find((event) => event.type === 'tool.started')!;
    const started: TraceEvent = {
      ...base,
      id: 'skill-resource-started',
      seq: 9_001,
      path: '1.9',
      parentPath: '1',
      label: 'Skill 资源读取 · ops-skill',
      source: 'ops-skill',
      status: 'run',
      payload: { input: { skillId: 'ops-skill', skillPath: 'SKILL.md' } },
    };
    const completed: TraceEvent = {
      ...started,
      id: 'skill-resource-completed',
      seq: 9_002,
      type: 'tool.completed',
      status: 'ok',
      durationMs: 120,
      payload: {
        metrics: {
          skillId: 'ops-skill',
          skillPath: 'SKILL.md',
          skillResourceStatus: 'LOADED',
          toolGroupActivationStatus: 'ACTIVATED',
          newlyActivatedGroups: 'ops_group',
          newlyActivatedTools: 'demo_tool, export_tool',
        },
      },
    };
    const events = [...mockTraceEvents, started, completed];
    const roots = projectTrace(events);
    const detail = describeTraceNode(findTraceNode(roots, '1.9')!, events, traceSpanMs(roots));
    const byLabel = new Map(detail.fields.map((field) => [field.label, field.value]));

    expect(byLabel.get('调用类型')).toBe('Skill 资源读取');
    expect(byLabel.get('Skill')).toBe('ops-skill');
    expect(byLabel.get('资源读取结果')).toBe('已读取');
    expect(byLabel.get('工具组激活结果')).toBe('已激活');
    expect(byLabel.get('本次新增工具组')).toBe('ops_group');
    expect(byLabel.get('本次新增工具')).toBe('demo_tool, export_tool');
  });
});

describe('projectRunMeta', () => {
  it('迭代数按 reasoning 起点统计，运行中时状态为运行中', () => {
    const meta = projectRunMeta(mockTraceEvents, mockRunFallback);
    expect(meta.iterations).toBe(3);
    expect(meta.status).toBe('运行中');
    expect(meta.tone).toBe('run');
  });

  it('出现 run.completed 后判为成功', () => {
    const completed = [
      ...mockTraceEvents,
      {
        ...mockTraceEvents[0],
        id: 'done',
        seq: 99,
        type: 'run.completed' as const,
        durationMs: 30_000,
      },
    ];
    const meta = projectRunMeta(completed, mockRunFallback);
    expect(meta.status).toBe('成功');
    expect(meta.durationMs).toBe(30_000);
  });

  it('后端 runInfo 的取消终态优先于事件推断', () => {
    const meta = projectRunMeta(mockTraceEvents, {
      ...mockRunFallback,
      status: 'cancelled',
      tone: 'wait',
      errorCode: 'USER_CANCELLED',
    });

    expect(meta.status).toBe('已取消');
    expect(meta.tone).toBe('wait');
    expect(meta.errorCode).toBe('USER_CANCELLED');
  });

  it('runInfo 尚未加载时，run.completed 的 wait 状态推断为已取消', () => {
    const cancelled = [
      ...mockTraceEvents,
      {
        ...mockTraceEvents[0],
        id: 'cancelled-meta',
        seq: 100,
        type: 'run.completed' as const,
        status: 'wait' as const,
        durationMs: 30_000,
      },
    ];
    const meta = projectRunMeta(cancelled, mockRunFallback);

    expect(meta.status).toBe('已取消');
    expect(meta.tone).toBe('wait');
  });
});
