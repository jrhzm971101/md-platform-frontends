/*
 * 事件 → 调用树投影。
 *
 * 纯函数：输入事件数组，输出页面用的树与节点详情。没有副作用、不碰状态，
 * 所以可以直接在测试里断言，也可以在 worker 里复用。
 * 「原始事件是唯一事实来源，树只是它的可读投影」—— 刷新页面时重算即可。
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

/**
 * 按路径建树。事件的到达顺序不影响结果 —— 只有 seq 影响持续时间与「进行中」的判定。
 */
export type TraceToolStats = Record<string, Record<string, number>>;

export function projectTrace(events: TraceEvent[], toolStats?: TraceToolStats): TraceNode[] {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const nodes = new Map<string, TraceNode>();

  for (const event of ordered) {
    const standalone = presentEvent(event.type).standalone;
    const existing = nodes.get(event.path);

    if (!existing) {
      if (!standalone) continue; // 只有完成事件而没有起点，说明历史没取全，先不建节点
      nodes.set(event.path, {
        path: event.path,
        depth: depthOf(event.path),
        kind: event.kind,
        label: event.label,
        source: event.source,
        status: event.status,
        durationMs: event.durationMs,
        tokens: event.tokens,
        startedAt: event.occurredAt,
        open: eventOpen(event),
        children: [],
        eventIds: [event.id],
      });
      continue;
    }

    existing.eventIds.push(event.id);
    if (event.durationMs !== null) existing.durationMs = event.durationMs;
    if (event.tokens !== null) existing.tokens = event.tokens;
    if (event.source) existing.source = event.source;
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
    list.sort((a, b) => {
      const aSeg = a.path.split('.').map(Number);
      const bSeg = b.path.split('.').map(Number);
      for (let i = 0; i < Math.max(aSeg.length, bSeg.length); i += 1) {
        const diff = (aSeg[i] ?? -1) - (bSeg[i] ?? -1);
        if (diff !== 0) return diff;
      }
      return 0;
    });
    for (const item of list) sortRecursive(item.children);
  };
  sortRecursive(roots);
  const foldedStats = foldedToolsByAgent(ordered);
  const liveToolStats = normalizeToolStats(toolStats);
  attachReasoningSummaries(roots, reasoningOutputsByPath(ordered));
  attachToolSummaries(roots, toolInputsByPath(ordered));
  attachSubagentSummaries(
    roots,
    foldedStats,
    liveToolStats,
  );
  return expandFoldedTools(
    roots,
    liveToolStats.size > 0 ? liveToolStats : foldedStats,
  );
}

interface FoldedAgentTools {
  count: number;
  toolNames: string[];
  countsByTool: Record<string, number>;
}

function reasoningOutputsByPath(events: TraceEvent[]): Map<string, Record<string, unknown>> {
  const result = new Map<string, Record<string, unknown>>();
  for (const event of events) {
    if (event.type !== 'reasoning.completed') continue;
    const output = event.payload?.output;
    if (output && typeof output === 'object' && !Array.isArray(output)) {
      result.set(event.path, output as Record<string, unknown>);
    }
  }
  return result;
}

function toolInputsByPath(events: TraceEvent[]): Map<string, Record<string, unknown>> {
  const result = new Map<string, Record<string, unknown>>();
  for (const event of events) {
    if (event.kind !== 'acting' && event.kind !== 'tool') continue;
    const input = event.payload?.input;
    if (input && typeof input === 'object' && !Array.isArray(input)) {
      result.set(event.path, input as Record<string, unknown>);
    }
  }
  return result;
}

function attachToolSummaries(
  nodes: TraceNode[],
  inputs: Map<string, Record<string, unknown>>,
): void {
  for (const node of nodes) {
    attachToolSummaries(node.children, inputs);
    if (node.kind !== 'tool' && node.kind !== 'acting') continue;
    const input = inputs.get(node.path);
    const summary = typeof input?.actionSummary === 'string' ? input.actionSummary.trim() : '';
    if (summary && !node.label.startsWith('常规工具调用汇总')) {
      node.summary = summary;
    }
  }
}

function cleanSummaryText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\.\.\.\(\+\d+\)\s*$/, '')
    .replace(/^```[\w-]*\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clipSummary(text: string, maxLength = 160): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

function plannedToolNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const names = raw
    .map((item) => String(item ?? '').split('#')[0]?.trim() ?? '')
    .filter(Boolean);
  return [...new Set(names)];
}

function reasoningSummary(output: Record<string, unknown> | undefined): {
  summary?: string;
  nextTools?: string[];
} {
  if (!output) return {};
  const nextTools = plannedToolNames(output.plannedTools);
  const text = cleanSummaryText(output.text);
  const thinking = cleanSummaryText(output.thinking);
  const excerpt = text || thinking;
  if (excerpt) {
    return {
      summary: clipSummary(excerpt),
      ...(nextTools.length ? { nextTools } : {}),
    };
  }
  if (nextTools.length) {
    return { summary: `准备调用 ${nextTools.join('、')}`, nextTools };
  }
  return {};
}

function attachReasoningSummaries(
  nodes: TraceNode[],
  outputs: Map<string, Record<string, unknown>>,
): void {
  for (const node of nodes) {
    attachReasoningSummaries(node.children, outputs);
    if (node.kind !== 'reasoning') continue;
    const derived = reasoningSummary(outputs.get(node.path));
    if (derived.summary) node.summary = derived.summary;
    if (derived.nextTools) node.nextTools = derived.nextTools;
  }
}

function normalizeToolStats(stats?: TraceToolStats): Map<string, FoldedAgentTools> {
  const result = new Map<string, FoldedAgentTools>();
  if (!stats || typeof stats !== 'object') return result;
  for (const [agentName, tools] of Object.entries(stats)) {
    if (!agentName || !tools || typeof tools !== 'object') continue;
    let count = 0;
    const toolNames: string[] = [];
    const countsByTool: Record<string, number> = {};
    for (const [toolName, rawCount] of Object.entries(tools)) {
      const value = Number(rawCount);
      if (!toolName || !Number.isFinite(value) || value <= 0) continue;
      count += value;
      toolNames.push(toolName);
      countsByTool[toolName] = value;
    }
    if (count > 0) result.set(agentName, { count, toolNames, countsByTool });
  }
  return result;
}

/**
 * SUMMARY 轨迹模式把普通成功工具折叠成根节点下的一条“常规工具调用汇总”，
 * input.tools 形如 { "nacos_agent · get-nacos-config": 8 }。
 * 历史 run（以及之后的新 run）都要把这份折叠计数还原到对应子 Agent 的摘要里，
 * 否则子 Agent 行会只统计显式 ACTING 节点，看起来像“0 次工具”。
 */
function foldedToolsByAgent(events: TraceEvent[]): Map<string, FoldedAgentTools> {
  const result = new Map<string, FoldedAgentTools>();
  const seenPaths = new Set<string>();
  for (const event of events) {
    if (event.kind !== 'acting' || seenPaths.has(event.path)) continue;
    const input = event.payload?.input ?? event.payload?.output;
    if (!input || typeof input !== 'object') continue;
    const record = input as Record<string, unknown>;
    if (record.folded !== true) continue;
    const tools = record.tools;
    if (!tools || typeof tools !== 'object') continue;
    seenPaths.add(event.path);
    for (const [key, rawCount] of Object.entries(tools as Record<string, unknown>)) {
      const count = Number(rawCount);
      if (!Number.isFinite(count) || count <= 0) continue;
      const separator = key.indexOf(' · ');
      if (separator <= 0) continue;
      const agentName = key.slice(0, separator).trim();
      const toolName = key.slice(separator + 3).trim();
      if (!agentName || !toolName) continue;
      const entry = result.get(agentName)
        ?? { count: 0, toolNames: [], countsByTool: {} };
      entry.count += count;
      entry.countsByTool[toolName] = (entry.countsByTool[toolName] ?? 0) + count;
      if (!entry.toolNames.includes(toolName)) entry.toolNames.push(toolName);
      result.set(agentName, entry);
    }
  }
  return result;
}

function foldedToolsForNode(
  node: TraceNode,
  foldedByAgent: Map<string, FoldedAgentTools>,
): FoldedAgentTools | undefined {
  const candidates: string[] = [];
  const source = node.source?.trim();
  if (source) {
    candidates.push(source);
    const slash = source.lastIndexOf('/');
    if (slash >= 0 && slash < source.length - 1) candidates.push(source.slice(slash + 1));
  }
  const labelAgent = node.label.match(/·\s*([A-Za-z][A-Za-z0-9_-]*)/);
  if (labelAgent) candidates.push(labelAgent[1]);
  candidates.push(node.label.trim());
  for (const candidate of candidates) {
    const hit = foldedByAgent.get(candidate);
    if (hit) return hit;
  }
  return undefined;
}

function attachSubagentSummaries(
  nodes: TraceNode[],
  foldedByAgent: Map<string, FoldedAgentTools>,
  liveByAgent: Map<string, FoldedAgentTools>,
): void {
  for (const node of nodes) {
    attachSubagentSummaries(node.children, foldedByAgent, liveByAgent);
    if (node.kind !== 'subagent') continue;
    const folded = foldedToolsForNode(node, foldedByAgent);
    const live = foldedToolsForNode(node, liveByAgent);
    if (node.children.length === 0 && !folded && !live) continue;
    const descendants = flattenTrace(node.children);
    const tools = descendants.filter((item) => item.kind === 'tool' || item.kind === 'acting');
    const toolNames = new Set(tools.map((item) => {
      const match = item.label.match(/(?:工具调用|Skill 资源读取)\s*·\s*([^·]+)/);
      return (match?.[1] ?? item.label).trim();
    }));
    if (live) {
      // 事实表是运行中 / 历史 run 最完整的口径：既包含折叠工具也包含单独展开的工具。
      live.toolNames.forEach((name) => toolNames.add(name));
      node.subagentSummary = {
        actionCount: descendants.length - tools.length + live.count,
        reasoningCount: descendants.filter((item) => item.kind === 'reasoning').length,
        toolCount: live.count,
        toolNames: [...toolNames],
      };
      continue;
    }
    if (folded) folded.toolNames.forEach((name) => toolNames.add(name));
    const foldedCount = folded?.count ?? 0;
    node.subagentSummary = {
      actionCount: descendants.length + foldedCount,
      reasoningCount: descendants.filter((item) => item.kind === 'reasoning').length,
      toolCount: tools.length + foldedCount,
      toolNames: [...toolNames],
    };
  }
}

function explicitToolStatName(node: TraceNode): string | null {
  if (node.label.startsWith('常规工具调用汇总')) return null;
  if (node.label.startsWith('Skill 资源读取')) return 'load_skill_through_path';
  const match = node.label.match(/(?:工具调用|Skill 资源读取)\s*·\s*([^·]+)/);
  return match?.[1]?.trim() || null;
}

/**
 * “全部节点”视图把被 SUMMARY 折叠掉的动作逐条还原成可展开的节点：
 * 工具事实表有真实调用次数，先用显式 ACTING 节点抵扣，剩余次数逐个生成轻量工具节点。
 * 这些轻量节点只带工具名（原始参数当时没有落轨迹，无法伪造），关键视图会过滤掉它们，
 * 继续用子 Agent 汇总行展示总数。
 */
function expandFoldedTools(
  nodes: TraceNode[],
  liveByAgent: Map<string, FoldedAgentTools>,
): TraceNode[] {
  const expanded: TraceNode[] = [];
  for (const node of nodes) {
    const children = expandFoldedTools(node.children, liveByAgent);
    if (liveByAgent.size === 0) {
      expanded.push({ ...node, children });
      continue;
    }
    const visibleChildren = children.filter((child) =>
      !(child.kind === 'acting' && child.label.startsWith('常规工具调用汇总')));
    const stats = (node.kind === 'agent' || node.kind === 'subagent')
      ? foldedToolsForNode(node, liveByAgent)
      : undefined;
    if (!stats) {
      expanded.push({ ...node, children: visibleChildren });
      continue;
    }
    const existing = new Map<string, number>();
    for (const child of visibleChildren) {
      if (child.kind !== 'tool' && child.kind !== 'acting') continue;
      const toolName = explicitToolStatName(child);
      if (toolName) existing.set(toolName, (existing.get(toolName) ?? 0) + 1);
    }
    const synthetic: TraceNode[] = [];
    let index = 0;
    for (const toolName of stats.toolNames) {
      const total = stats.countsByTool[toolName] ?? 0;
      const remaining = Math.max(0, total - (existing.get(toolName) ?? 0));
      for (let i = 0; i < remaining; i += 1) {
        index += 1;
        synthetic.push({
          path: `${node.path}.s${index}`,
          depth: node.depth + 1,
          kind: 'tool',
          label: toolName === 'load_skill_through_path'
            ? 'Skill 资源读取 · load_skill_through_path'
            : `工具调用 · ${toolName}`,
          source: '汇总还原',
          status: 'ok',
          durationMs: null,
          tokens: null,
          startedAt: node.startedAt,
          open: false,
          synthetic: true,
          children: [],
          eventIds: [],
        });
      }
    }
    expanded.push({ ...node, children: [...visibleChildren, ...synthetic] });
  }
  return expanded;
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

/** 根节点耗时，用作耗时条的分母。 */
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
  const children = subagent.children.filter((node) => !node.synthetic);
  if (children.length <= limit) return children.map((node) => node.path);

  const picked = new Set<string>();
  const add = (node: TraceNode | undefined) => {
    if (node && picked.size < limit) picked.add(node.path);
  };

  children
    .filter((node) => node.kind === 'error' || node.open || node.status === 'err' || node.status === 'wait')
    .forEach(add);
  add(children.find((node) => node.kind === 'reasoning'));

  const seenTools = new Set<string>();
  for (const node of children) {
    if (node.kind !== 'tool' && node.kind !== 'acting') continue;
    const match = node.label.match(/(?:工具调用|Skill 资源读取)\s*·\s*([^·]+)/);
    const tool = (match?.[1] ?? node.label).trim();
    if (seenTools.has(tool)) continue;
    seenTools.add(tool);
    add(node);
  }

  const slowest = [...children]
    .filter((node) => !picked.has(node.path) && node.kind !== 'agent')
    .sort((left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0));
  for (const node of slowest) add(node);
  return [...picked];
}

/**
 * 长链路默认展示的关键节点视图。
 *
 * <p>保留根、失败/取消/运行中节点、子 Agent、子 Agent 的首层关键动作（首个推理、
 * 不同工具和异常/慢节点）以及全局耗时最高的少量节点，并补齐祖先。
 * 这样默认展开子 Agent 时立刻能看到“推理了什么、调用了哪些工具”，而不是只看到一个空壳。
 * 其余节点不删除，只折叠为 hiddenCount；用户切到“全部节点”即可恢复。
 */
export function selectKeyTrace(nodes: TraceNode[], slowLimit = 8): KeyTraceSelection {
  const all = flattenTrace(nodes);
  if (all.length === 0) {
    return { nodes: [], shownCount: 0, hiddenCount: 0 };
  }
  const keep = new Set<string>();
  for (const node of all) {
    if (node.depth === 0) keep.add(node.path);
    if (node.kind === 'error'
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
    .filter((node) => node.depth > 0 && node.kind !== 'agent' && !node.synthetic)
    .sort((left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0))
    .slice(0, Math.max(0, slowLimit));
  for (const node of slowest) keep.add(node.path);

  // 关键节点必须带着祖先一起保留，否则剪枝后会变成脱离根节点的孤儿。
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
  return events.filter((event) => event.path === node.path).sort((a, b) => a.seq - b.seq);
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
  if (payload.input !== undefined) {
    sections.push({ title: '输入参数', json: pretty(payload.input) });
  }
  if (payload.output !== undefined) {
    sections.push({ title: '输出结果', json: pretty(payload.output) });
  }
  if (payload.note) {
    sections.push({ title: '说明', json: payload.note });
  }

  const metrics = payload.metrics ?? {};
  const inputTokens = metrics.inputTokens;
  const outputTokens = metrics.outputTokens;
  const fields: TraceNodeDetail['fields'] = [
    { key: 'type', label: '调用类型', value: describeKind(node), group: 'basic' },
    // 没来源就打「—」，别把 JS 的 null 直接印到界面上（耗时 / Token 也是这么处理的）。
    { key: 'source', label: sourceLabel(node), value: node.source ?? '—', group: 'basic', mono: true },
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
      note:
        inputTokens !== undefined && outputTokens !== undefined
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
    if (key === 'inputTokens' || key === 'outputTokens' || key === 'totalTokens' || key === 'model') {
      continue;
    }
    fields.push(metricField(key, value, metrics));
  }
  fields.sort((left, right) => fieldRank(left) - fieldRank(right));

  return { node, fields, sections };
}

const FIELD_ORDER = [
  'type',
  'status',
  'source',
  'duration',
  'totalTokens',
  'cachedTokens',
  'dispatchStatus',
  'taskId',
  'childSession',
  'skillId',
  'skillPath',
  'skillResourceStatus',
  'toolGroupActivationStatus',
  'activeToolGroups',
  'newlyActivatedGroups',
  'availableTools',
  'newlyActivatedTools',
  'alreadyActive',
  'contextPolicyMode',
  'contextSource',
  'contextBudgetTokens',
  'contextTokensBefore',
  'contextTokensAfter',
  'contextMemoryFlushMode',
  'contextMemoryFlushIntervalMs',
  'contextToolResultsPruned',
  'contextMessagesDropped',
  'contextTruncated',
  'contextOverflowRetried',
  'contextGuardError',
];

function fieldRank(field: TraceNodeDetail['fields'][number]): number {
  const index = FIELD_ORDER.indexOf(field.key);
  return index < 0 ? FIELD_ORDER.length : index;
}

function describeKind(node: TraceNode): string {
  if (isSkillAccess(node)) return 'Skill 资源读取';
  switch (node.kind) {
    case 'agent':
      return 'Agent 运行';
    case 'reasoning':
      return '模型调用';
    case 'acting':
      return '动作执行';
    case 'tool':
      return '工具调用';
    case 'subagent':
      return '子 Agent 调用';
    case 'error':
      return '运行异常';
    default:
      return node.kind;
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
  'contextSource',
  'contextPolicyMode',
  'contextBudgetTokens',
  'contextTokensBefore',
  'contextTokensAfter',
  'contextMemoryFlushMode',
  'contextMemoryFlushIntervalMs',
  'contextToolResultsPruned',
  'contextMessagesDropped',
  'contextTruncated',
  'contextOverflowRetried',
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
  const display =
    key === 'contextMemoryFlushIntervalMs'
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
  if (typeof value === 'string') {
    return ENUM_LABELS[value] ?? value;
  }
  if (key.endsWith('Ms')) {
    return formatDuration(value);
  }
  if (
    key.includes('Tokens')
    || key === 'cachedTokens'
    || key === 'contextToolResultsPruned'
    || key === 'contextMessagesDropped'
  ) {
    return value.toLocaleString('en-US');
  }
  if (key === 'contextTruncated' || key === 'contextOverflowRetried') {
    return value ? '是' : '否';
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

/**
 * 从事件里推导 run 级元信息：迭代次数、总耗时、token。
 * 后端给了 RunSummary 就用它兜底，页面不必自己算。
 */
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
    // 父子关系只在 run 级元信息里有（事件流里根本没有这个信息），原样透传，不做任何推导
    parentRunId: fallback.parentRunId,
    taskId: fallback.taskId,
  };
}

function eventOpen(event: TraceEvent): boolean {
  // wait 通常表示后台子 Agent 尚未返回；run.completed 上的 wait 表示“已取消”，
  // 它已经收口，不能继续当作 pending。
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
