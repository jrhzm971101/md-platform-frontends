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
