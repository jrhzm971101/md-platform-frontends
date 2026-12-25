/*
 * 事件 → 调用树投影。
 *
 * 唯一事实来源是后端事件流。父路径已经由后端依据 agentSession / childSession 和真实
 * phase 计算，前端只投影，不再从工具事实表补造动作，也不靠时间区间猜父子关系。
 */
import { presentEvent } from './eventPresentation';
import { formatDuration } from '@/lib/format';
import type { RunStatus, Tone } from '@/api/types';
import type {
  TraceEvent,
  TraceNode,
  TraceNodeDetail,
  TraceNodeSection,
  TraceRunMeta,
} from './model';

function depthOf(path: string): number {
  return path.split('.').length - 1;
}

function pretty(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function isLegacyAggregate(event: TraceEvent): boolean {
  if (event.label.startsWith('常规工具调用汇总')) return true;
  const input = recordOf(event.payload?.input);
  const output = recordOf(event.payload?.output);
  return input?.folded === true || output?.folded === true;
}

function legacyAggregateLabel(events: TraceEvent[]): string | undefined {
  const event = events.find(isLegacyAggregate);
  if (!event) return undefined;
  const input = recordOf(event.payload?.input);
  const output = recordOf(event.payload?.output);
  const count = Number(input?.toolCount ?? output?.toolCount ?? 0);
  return count > 0
    ? `历史工具汇总（原始动作未记录） · ${count} 项`
    : '历史工具汇总（原始动作未记录）';
}

export interface AsyncRunLink {
  taskId: string;
  runId: string;
}

/** 按真实 parentPath 建树。事件到达顺序可乱，最终由 path 决定层级。 */
export function projectTrace(
  events: TraceEvent[],
  asyncRuns: AsyncRunLink[] = [],
): TraceNode[] {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const nodes = new Map<string, TraceNode>();

  for (const event of ordered) {
    const standalone = presentEvent(event.type).standalone;
    const existing = nodes.get(event.path);
    if (!existing) {
      if (!standalone) continue;
      nodes.set(event.path, {
        path: event.path,
        sourceRunId: event.runId,
        sourcePath: event.path,
        depth: depthOf(event.path),
        kind: event.kind,
        label: event.label,
        source: event.source,
        status: event.status,
        durationMs: event.durationMs,
        tokens: event.tokens,
        startedAt: event.occurredAt,
        open: eventOpen(event),
        key: event.context?.key === true,
        legacyAggregate: isLegacyAggregate(event),
        children: [],
        eventIds: [event.id],
      });
      continue;
    }

    existing.eventIds.push(event.id);
    if (event.durationMs !== null) existing.durationMs = event.durationMs;
    if (event.tokens !== null) existing.tokens = event.tokens;
    if (event.source) existing.source = event.source;
    if (event.context?.key) existing.key = true;
    if (existing.kind === 'subagent') {
      const output = recordOf(event.payload?.output);
      const taskId = output?.taskId;
      if (typeof taskId === 'string' && taskId.trim()) {
        existing.asyncTaskId = taskId.trim();
      }
    }
    existing.status = event.status;
    existing.open = eventOpen(event);
  }

  const roots: TraceNode[] = [];
  for (const node of nodes.values()) {
    if (node.depth === 0) {
      roots.push(node);
      continue;
    }
    const parentPath = node.path.slice(0, node.path.lastIndexOf('.'));
    const parent = nodes.get(parentPath);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  const sortRecursive = (list: TraceNode[]) => {
    list.sort((a, b) => comparePath(a.path, b.path));
    for (const item of list) sortRecursive(item.children);
  };
  sortRecursive(roots);

  attachToolSummaries(roots, toolInputsByPath(ordered), actionSummariesByPath(ordered));
  attachLegacyLabels(roots, ordered);
  attachSubagentSummaries(roots);
  attachAsyncRunLinks(roots, asyncRuns);
  return roots;
}

function attachAsyncRunLinks(nodes: TraceNode[], asyncRuns: AsyncRunLink[]): void {
  if (asyncRuns.length === 0) return;
  const byTask = new Map(asyncRuns.map((run) => [run.taskId, run.runId]));
  for (const node of nodes) {
    attachAsyncRunLinks(node.children, asyncRuns);
    if (node.kind !== 'subagent' || !node.asyncTaskId) continue;
    const runId = byTask.get(node.asyncTaskId);
    if (runId) node.asyncRunId = runId;
  }
}

/**
 * 将已经懒加载的异步子 run 节点挂到对应派发节点下。
 *
 * <p>异步子 Agent 在父 run 收口后才启动，是独立 run；这里只做路径重编号，
 * 事件仍保留各自 sourceRunId/sourcePath，详情查询不会串 run。
 */
export function attachLoadedAsyncChildren(
  nodes: TraceNode[],
  loadedEvents: Record<string, TraceEvent[]>,
): TraceNode[] {
  return nodes.map((node) => {
    const children = attachLoadedAsyncChildren(node.children, loadedEvents);
    if (node.kind !== 'subagent' || !node.asyncRunId) {
      return { ...node, children };
    }
    const events = loadedEvents[node.asyncRunId];
    if (!events || events.length === 0) return { ...node, children };
    const childRoot = projectTrace(events)[0];
    if (!childRoot) return { ...node, children };
    const offset = children.length;
    const nested = childRoot.children.map((child, index) => (
      rebaseNode(child, `${node.path}.${offset + index + 1}`, node.depth + 1)
    ));
    return { ...node, children: [...children, ...nested] };
  });
}

function rebaseNode(node: TraceNode, path: string, depth: number): TraceNode {
  return {
    ...node,
    path,
    sourcePath: node.sourcePath ?? node.path,
    depth,
    children: node.children.map((child, index) => (
      rebaseNode(child, `${path}.${index + 1}`, depth + 1)
    )),
  };
}

function comparePath(left: string, right: string): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? -1) - (b[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

function toolInputsByPath(events: TraceEvent[]): Map<string, Record<string, unknown>> {
  const result = new Map<string, Record<string, unknown>>();
  for (const event of events) {
    if (event.kind !== 'acting' && event.kind !== 'tool') continue;
    const input = recordOf(event.payload?.input);
    if (input) result.set(event.path, input);
  }
  return result;
}

function actionSummariesByPath(events: TraceEvent[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const event of events) {
    const summary = event.context?.actionSummary?.trim();
    if (summary) result.set(event.path, summary);
  }
  return result;
}

function attachToolSummaries(
  nodes: TraceNode[],
  inputs: Map<string, Record<string, unknown>>,
  actionSummaries: Map<string, string>,
): void {
  for (const node of nodes) {
    attachToolSummaries(node.children, inputs, actionSummaries);
    if (node.kind !== 'tool' && node.kind !== 'acting') continue;
    const input = inputs.get(node.path);
    const summary = actionSummaries.get(node.path)
      ?? (typeof input?.actionSummary === 'string' ? input.actionSummary.trim() : '');
    if (summary && !node.legacyAggregate) node.summary = summary;
  }
}

function attachLegacyLabels(nodes: TraceNode[], events: TraceEvent[]): void {
  for (const node of nodes) {
    if (node.legacyAggregate) {
      const label = legacyAggregateLabel(events.filter((event) => event.path === node.path));
      if (label) node.label = label;
      node.summary = '该历史 run 生成时未记录逐条工具事件，无法恢复真实动作';
    }
    attachLegacyLabels(node.children, events);
  }
}

function attachSubagentSummaries(nodes: TraceNode[]): void {
  for (const node of nodes) {
    attachSubagentSummaries(node.children);
    if (node.kind !== 'subagent' || node.children.length === 0) continue;
    const descendants = flattenTrace(node.children);
    const tools = descendants.filter((item) => item.kind === 'tool' || item.kind === 'acting');
    const toolNames = new Set(tools.map((item) => {
      const match = item.label.match(/(?:工具调用|Skill 资源读取)\s*·\s*([^·]+)/);
      return (match?.[1] ?? item.source ?? item.label).trim();
    }).filter(Boolean));
    node.subagentSummary = {
      actionCount: descendants.length,
      reasoningCount: descendants.filter((item) => item.kind === 'reasoning').length,
      toolCount: tools.length,
      toolNames: [...toolNames],
    };
  }
}

export function findTraceNode(nodes: TraceNode[], path: string): TraceNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    const hit = findTraceNode(node.children, path);
    if (hit) return hit;
  }
  return null;
}

export function flattenTrace(nodes: TraceNode[]): TraceNode[] {
  return nodes.flatMap((node) => [node, ...flattenTrace(node.children)]);
}

export function countTraceNodes(nodes: TraceNode[]): number {
  return flattenTrace(nodes).length;
}

export function traceSpanMs(nodes: TraceNode[]): number {
  const all = flattenTrace(nodes);
  return Math.max(1, ...all.map((node) => node.durationMs ?? 0));
}

export interface KeyTraceSelection {
  nodes: TraceNode[];
  shownCount: number;
  hiddenCount: number;
}

function keySubagentActionPaths(subagent: TraceNode, limit = 8): string[] {
  const children = subagent.children;
  if (children.length <= limit) return children.map((node) => node.path);
  const picked = new Set<string>();
  const add = (node: TraceNode | undefined) => {
    if (node && picked.size < limit) picked.add(node.path);
  };
  children
    .filter((node) => node.key || node.kind === 'error' || node.kind === 'control'
      || node.open || node.status === 'err' || node.status === 'wait')
    .forEach(add);
  add(children.find((node) => node.kind === 'reasoning'));
  const slowest = [...children]
    .filter((node) => !picked.has(node.path) && node.kind !== 'agent')
    .sort((left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0));
  for (const node of slowest) add(node);
  return [...picked];
}

/** 关键节点只是展示过滤：不修改事件，也不改变主/子 Agent 的归属。 */
export function selectKeyTrace(nodes: TraceNode[], slowLimit = 8): KeyTraceSelection {
  const all = flattenTrace(nodes);
  if (all.length === 0) {
    return { nodes: [], shownCount: 0, hiddenCount: 0 };
  }
  const keep = new Set<string>();
  for (const node of all) {
    if (node.depth === 0
        || node.key
        || node.kind === 'error'
        || node.kind === 'control'
        || node.kind === 'subagent'
        || node.status === 'err'
        || node.status === 'wait'
        || node.open) {
      keep.add(node.path);
    }
  }
  for (const node of all) {
    if (node.kind !== 'subagent') continue;
    for (const path of keySubagentActionPaths(node)) keep.add(path);
  }
  const slowest = all
    .filter((node) => node.depth > 0 && node.kind !== 'agent')
    .sort((left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0))
    .slice(0, Math.max(0, slowLimit));
  for (const node of slowest) keep.add(node.path);
  for (const path of [...keep]) {
    const segments = path.split('.');
    for (let i = 1; i < segments.length; i += 1) {
      keep.add(segments.slice(0, i).join('.'));
    }
  }
  const prune = (list: TraceNode[]): TraceNode[] => list
    .filter((node) => keep.has(node.path))
    .map((node) => ({ ...node, children: prune(node.children) }));
  const selected = prune(nodes);
  const shownCount = flattenTrace(selected).length;
  return {
    nodes: selected,
    shownCount,
    hiddenCount: Math.max(0, all.length - shownCount),
  };
}

function eventsOf(node: TraceNode, events: TraceEvent[]): TraceEvent[] {
  const sourcePath = node.sourcePath ?? node.path;
  return events.filter((event) => event.path === sourcePath)
    .sort((a, b) => a.seq - b.seq);
}

export function describeTraceNode(
  node: TraceNode,
  events: TraceEvent[],
  spanMs: number,
): TraceNodeDetail {
  const ordered = eventsOf(node, events);
  const latest = ordered[ordered.length - 1];
  const payload = latest?.payload ?? {};
  const sections: TraceNodeSection[] = [];
  if (node.kind === 'reasoning') {
    if (payload.input !== undefined) {
      sections.push({ title: '输入上下文', json: pretty(payload.input) });
    }
    sections.push(...reasoningSections(payload.output));
  } else {
    if (payload.input !== undefined) {
      sections.push({ title: '输入参数', json: pretty(payload.input) });
    }
    if (payload.output !== undefined) {
      sections.push({ title: '输出结果', json: pretty(payload.output) });
    }
  }
  if (payload.note) sections.push({ title: '说明', json: payload.note });

  const metrics = payload.metrics ?? {};
  const inputTokens = metrics.inputTokens;
  const outputTokens = metrics.outputTokens;
  const fields: TraceNodeDetail['fields'] = [
    { key: 'type', label: '调用类型', value: describeKind(node), group: 'basic' },
    {
      key: 'source',
      label: sourceLabel(node),
      value: node.source ?? '—',
      group: 'basic',
      mono: true,
    },
    {
      key: 'duration',
      label: '耗时',
      value: formatDuration(node.durationMs),
      group: 'basic',
      note: node.durationMs === null
        ? undefined
        : `耗时占比 ${((node.durationMs / spanMs) * 100).toFixed(1)}%`,
    },
    {
      key: 'totalTokens',
      label: 'Token',
      value: node.tokens === null ? '—' : node.tokens.toLocaleString('en-US'),
      group: 'basic',
      note: inputTokens !== undefined && outputTokens !== undefined
        ? `输入 ${Number(inputTokens).toLocaleString('en-US')} / 输出 ${Number(outputTokens).toLocaleString('en-US')}`
        : undefined,
    },
    {
      key: 'status',
      label: '状态',
      value: '',
      group: 'basic',
      badge: { text: statusText(node), tone: node.status },
    },
  ];
  for (const [key, value] of Object.entries(metrics)) {
    if (key === 'inputTokens' || key === 'outputTokens'
        || key === 'totalTokens' || key === 'model') continue;
    fields.push(metricField(key, value, metrics));
  }
  fields.sort((left, right) => fieldRank(left) - fieldRank(right));
  return { node, fields, sections };
}

/** 模型步骤详情按语义分开，不再把 thinking/text/tools 混成一块 JSON。 */
function reasoningSections(rawOutput: unknown): TraceNodeSection[] {
  const output = recordOf(rawOutput);
  if (!output) return [];
  const sections: TraceNodeSection[] = [];
  const thinking = nonBlankText(output.thinking);
  const conclusion = nonBlankText(output.text);
  const plannedTools = Array.isArray(output.plannedTools)
    ? output.plannedTools
      .map((item) => String(item ?? '').split('#')[0]?.trim() ?? '')
      .filter(Boolean)
    : [];
  if (thinking) sections.push({ title: '思考过程', json: thinking });
  if (conclusion) sections.push({ title: '模型结论', json: conclusion });
  if (plannedTools.length > 0) {
    sections.push({
      title: '计划调用工具',
      json: plannedTools.map((tool, index) => `${index + 1}. ${tool}`).join('\n'),
    });
  }
  return sections;
}

function nonBlankText(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

const FIELD_ORDER = [
  'type', 'status', 'source', 'duration', 'totalTokens', 'cachedTokens',
  'dispatchStatus', 'taskId', 'childSession', 'skillId', 'skillPath',
  'skillResourceStatus', 'toolGroupActivationStatus', 'activeToolGroups',
  'newlyActivatedGroups', 'availableTools', 'newlyActivatedTools', 'alreadyActive',
  'contextPolicyMode', 'contextSource', 'contextBudgetTokens',
  'contextTokensBefore', 'contextTokensAfter', 'contextMemoryFlushMode',
  'contextMemoryFlushIntervalMs', 'contextToolResultsPruned',
  'contextMessagesDropped', 'contextTruncated', 'contextOverflowRetried',
  'contextGuardError',
];

function fieldRank(field: TraceNodeDetail['fields'][number]): number {
  const index = FIELD_ORDER.indexOf(field.key);
  return index < 0 ? FIELD_ORDER.length : index;
}

function describeKind(node: TraceNode): string {
  if (isSkillAccess(node)) return 'Skill 资源读取';
  switch (node.kind) {
    case 'agent': return 'Agent 运行';
    case 'reasoning': return '模型调用';
    case 'acting': return '动作执行';
    case 'tool': return '工具调用';
    case 'subagent': return '子 Agent 调用';
    case 'control': return '框架控制事件';
    case 'error': return '运行异常';
    default: return node.kind;
  }
}

function statusText(node: TraceNode): string {
  if (node.open) return node.status === 'wait' ? '等待中' : '运行中';
  return node.status === 'ok'
    ? '成功'
    : node.status === 'err'
      ? '失败'
      : node.status === 'wait'
        ? '已取消'
        : node.status;
}

function sourceLabel(node: TraceNode): string {
  if (isSkillAccess(node)) return 'Skill';
  if (node.kind === 'reasoning') return '模型';
  if (node.kind === 'tool') return '工具';
  if (node.kind === 'subagent') return '子 Agent';
  if (node.kind === 'control') return '控制事件';
  return '来源';
}

function isSkillAccess(node: TraceNode): boolean {
  return node.kind === 'tool' && node.label.startsWith('Skill 资源读取');
}

const METRIC_LABELS: Record<string, string> = {
  model: '模型',
  cachedTokens: '缓存 Token',
  dispatchStatus: '派发状态',
  taskId: '后台任务号',
  childSession: '子会话',
  skillId: 'Skill ID',
  skillPath: '加载路径',
  skillResourceStatus: '资源读取结果',
  toolGroupActivationStatus: '工具组激活结果',
  activeToolGroups: '当前激活工具组',
  newlyActivatedGroups: '本次新增工具组',
  availableTools: '当前可用工具',
  newlyActivatedTools: '本次新增工具',
  alreadyActive: '此前已激活',
  contextSource: '上下文统计来源',
  contextPolicyMode: '上下文策略',
  contextBudgetTokens: '上下文预算 Token',
  contextTokensBefore: '处理前上下文 Token',
  contextTokensAfter: '处理后上下文 Token',
  contextMemoryFlushMode: '记忆写入模式',
  contextMemoryFlushIntervalMs: '记忆写入间隔',
  contextToolResultsPruned: '清理工具结果数',
  contextMessagesDropped: '丢弃消息数',
  contextTruncated: '是否截断上下文',
  contextOverflowRetried: '是否触发溢出重试',
  contextGuardError: '上下文保护异常',
};

const CONTEXT_METRIC_KEYS = new Set([
  'contextSource', 'contextPolicyMode', 'contextBudgetTokens',
  'contextTokensBefore', 'contextTokensAfter', 'contextMemoryFlushMode',
  'contextMemoryFlushIntervalMs', 'contextToolResultsPruned',
  'contextMessagesDropped', 'contextTruncated', 'contextOverflowRetried',
  'contextGuardError',
]);

const ENUM_LABELS: Record<string, string> = {
  estimate: 'Token 估算',
  react_guard: 'REACT 上下文保护',
  DEFAULT: '默认',
  CUSTOM: '自定义',
  OFF: '关闭',
  ALWAYS: '每次写入',
  THROTTLED: '按间隔写入',
  NEVER: '不写入',
  accepted: '已受理',
  ACTIVATED: '已激活',
  ALREADY_ACTIVE: '此前已激活',
  NOT_ACTIVATED: '未激活',
  NO_TOOL_GROUP: '未绑定工具组',
  LOADED: '已读取',
  FAILED: '加载失败',
};

function metricField(
  key: string,
  value: number | string | boolean,
  metrics: Record<string, number | string | boolean>,
): TraceNodeDetail['fields'][number] {
  const label = METRIC_LABELS[key] ?? `扩展指标 · ${key}`;
  const display = key === 'contextMemoryFlushIntervalMs'
    && metrics.contextMemoryFlushMode === 'ALWAYS'
    && Number(value) === 0
    ? '不适用'
    : formatMetricValue(key, value);
  let note = METRIC_NOTES[key];
  if (key === 'contextTokensAfter' && metrics.contextTokensBefore !== undefined) {
    const before = Number(metrics.contextTokensBefore);
    const after = Number(value);
    if (Number.isFinite(before) && Number.isFinite(after)) {
      const delta = before - after;
      note = delta > 0
        ? `较处理前减少 ${delta.toLocaleString('en-US')} Token`
        : '本阶段未压缩上下文';
    }
  }
  return {
    key,
    label,
    value: display,
    group: CONTEXT_METRIC_KEYS.has(key) ? 'context' : 'basic',
    note,
    mono: typeof value === 'number' || key.endsWith('Mode') || key === 'contextSource',
  };
}

function formatMetricValue(key: string, value: number | string | boolean): string {
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string') return ENUM_LABELS[value] ?? value;
  if (key.endsWith('Ms')) return formatDuration(value);
  if (key.includes('Tokens') || key === 'cachedTokens'
      || key === 'contextToolResultsPruned' || key === 'contextMessagesDropped') {
    return value.toLocaleString('en-US');
  }
  return String(value);
}

const METRIC_NOTES: Record<string, string> = {
  cachedTokens: '命中上游缓存的输入 Token',
  dispatchStatus: '异步子 Agent 派发是否已被受理',
  taskId: '与父链路派发节点中的 task_id 对应',
  childSession: '后台子 Agent 使用的独立会话',
  skillPath: 'Skill 内被读取的资源路径',
  activeToolGroups: '读取完成后处于激活状态的工具组',
  newlyActivatedGroups: '本次调用新激活的工具组',
  availableTools: '当前激活工具组中的全部工具',
  newlyActivatedTools: '本次新激活工具组带来的工具',
  alreadyActive: '进入本次调用前，该 Skill 的工具组已经激活',
  contextPolicyMode: '本次运行采用的上下文策略',
  contextSource: '上下文 Token 的统计方式',
  contextBudgetTokens: '本次允许使用的最大上下文 Token',
  contextTokensBefore: '进入模型调用前的上下文规模',
  contextTokensAfter: '裁剪、压缩或驱逐后的上下文规模',
  contextMemoryFlushMode: '长期记忆的写入触发方式',
  contextMemoryFlushIntervalMs: '仅按间隔写入模式使用',
  contextToolResultsPruned: '因上下文预算被清理的工具结果数量',
  contextMessagesDropped: '因上下文预算被删除的历史消息数量',
  contextTruncated: '单条超长内容是否被截断',
  contextOverflowRetried: '模型报告溢出后是否执行紧急裁剪重试',
};

export function projectRunMeta(
  events: TraceEvent[],
  fallback: {
    runId: string;
    agentId: string;
    kind: 'react' | 'harness';
    sessionId: string;
    user: string;
    source: string;
    status?: RunStatus;
    tone?: Tone;
    errorCode?: string | null;
    durationMs: number;
    tokens: number;
    cacheHitRate: string;
    parentRunId: string | null;
    taskId: string | null;
  },
): TraceRunMeta {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const root = ordered.find((event) => event.kind === 'agent');
  const iterations = ordered.filter((event) => event.type === 'reasoning.started').length;
  const totalTokens = ordered.reduce((sum, event) => sum + (event.tokens ?? 0), 0);
  const completed = ordered.find((event) => event.type === 'run.completed');
  const failed = ordered.find((event) => event.type === 'error.raised');
  const cancelled = completed?.status === 'wait';
  const status = fallback.status
    ? runStatusText(fallback.status)
    : failed ? '失败' : cancelled ? '已取消' : completed ? '成功' : '运行中';
  const tone = fallback.tone
    ?? (failed ? 'err' : cancelled ? 'wait' : completed ? 'ok' : 'run');
  return {
    runId: fallback.runId,
    agentId: root?.label ?? fallback.agentId,
    agentKind: fallback.kind,
    sessionId: fallback.sessionId,
    user: fallback.user,
    source: fallback.source,
    status,
    tone,
    errorCode: fallback.errorCode ?? null,
    durationMs: completed?.durationMs ?? root?.durationMs ?? fallback.durationMs,
    iterations: iterations || 1,
    tokens: totalTokens || fallback.tokens,
    cacheHitRate: fallback.cacheHitRate,
    parentRunId: fallback.parentRunId,
    taskId: fallback.taskId,
  };
}

function eventOpen(event: TraceEvent): boolean {
  return event.status === 'run'
    || (event.status === 'wait' && event.type !== 'run.completed');
}

function runStatusText(status: RunStatus): string {
  switch (status) {
    case 'success': return '成功';
    case 'failed': return '失败';
    case 'cancelled': return '已取消';
    case 'timeout': return '超时';
    case 'rejected': return '已拒绝';
    case 'running': return '运行中';
  }
}
