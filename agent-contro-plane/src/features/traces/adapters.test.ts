import { describe, expect, it } from 'vitest';
import {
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
  it('把事件投影成调用树，并保留层级', () => {
    const roots = projectTrace(mockTraceEvents);
    expect(roots).toHaveLength(1);

    const root = roots[0];
    expect(root.label).toBe('workwx_batch_agent');
    expect(root.children.map((child) => child.path)).toEqual(['1.1', '1.2', '1.3', '1.4', '1.5']);

    const batch = findTraceNode(roots, '1.4');
    expect(batch?.children.map((child) => child.path)).toEqual(['1.4.1', '1.4.2', '1.4.3']);
  });

  it('子 Agent 节点按完整子树汇总推理与工具，关键视图保留其关键动作', () => {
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

    const selection = selectKeyTrace(roots, 1);
    expect(findTraceNode(selection.nodes, '1.1.1')).not.toBeNull();
    expect(findTraceNode(selection.nodes, '1.1.2')).not.toBeNull();
  });

  it('把 SUMMARY 模式的历史折叠工具计数还原到对应子 Agent 摘要', () => {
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
    const k8s = findTraceNode(roots, '1.2');

    expect(nacos?.subagentSummary).toEqual({
      actionCount: 12,
      reasoningCount: 1,
      toolCount: 11,
      toolNames: [
        'get-nacos-config',
        'get-nacos-config-list',
        'load_skill_through_path',
        'list-environment-instances',
      ],
    });
    // 折叠汇总本身不能再被当成一个独立的子 Agent 工具节点重复计数。
    expect(k8s?.subagentSummary).toBeUndefined();
  });

  it('运行中的 run 可以用工具事实统计实时补齐子 Agent 工具数', () => {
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
    ];

    const roots = projectTrace(events, {
      nacos_agent: {
        'get-nacos-config': 8,
        'load_skill_through_path': 1,
      },
    });
    const nacos = findTraceNode(roots, '1.1');

    expect(nacos?.subagentSummary).toEqual({
      actionCount: 10,
      reasoningCount: 1,
      toolCount: 9,
      toolNames: ['get-nacos-config', 'load_skill_through_path'],
    });
    const synthetic = nacos?.children.filter((child) => child.synthetic) ?? [];
    expect(synthetic).toHaveLength(9);
    expect(synthetic.filter((child) => child.label === '工具调用 · get-nacos-config')).toHaveLength(8);
    // 关键视图继续使用子 Agent 汇总行，不把逐条还原动作挤进关键路径。
    const selection = selectKeyTrace(roots, 1);
    expect(flattenTrace(selection.nodes).some((node) => node.synthetic)).toBe(false);
  });

  it('推理节点展示本轮决策摘要和下一步计划工具，而不是只有第几轮', () => {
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
        label: '第 3 轮推理 · e2_teroubleshooting_agent',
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
        label: '第 3 轮推理 · e2_teroubleshooting_agent',
        status: 'ok',
        durationMs: 1200,
        payload: {
          output: {
            text: '',
            thinking: 'The workwx v3 TSVs exist. Let me verify the summary and row counts...(+120)',
            plannedTools: ['execute#call_00_'],
          },
        },
      },
    ];

    const node = findTraceNode(projectTrace(events), '1.1');

    expect(node?.summary).toBe('The workwx v3 TSVs exist. Let me verify the summary and row counts');
    expect(node?.nextTools).toEqual(['execute']);
    expect(node?.label).toContain('第 3 轮推理');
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
  it('关键视图保留错误/子 Agent/运行中/慢节点及其祖先，其余折叠计数', () => {
    const roots = projectTrace(mockTraceEvents);
    const selection = selectKeyTrace(roots, 1);

    expect(findTraceNode(selection.nodes, '1')).not.toBeNull();
    expect(findTraceNode(selection.nodes, '1.4')).not.toBeNull();
    expect(findTraceNode(selection.nodes, '1.5')).not.toBeNull();
    expect(selection.shownCount + selection.hiddenCount)
      .toBe(flattenTrace(roots).length);
    expect(selection.hiddenCount).toBeGreaterThan(0);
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
