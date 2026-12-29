import type { ChatTurn, ExecutionDetail, ExecutionStep } from './model';

let executionStepCounter = 0;
const MAX_HARNESS_STEP_DETAILS = 12;
export const MAX_HARNESS_STEPS = 20;

/** 过程摘要只给人一个“刚做了什么”的线索，不承担正文和排障用途。 */
export function compactProcessText(raw: string): string {
  const compact = raw
    .replace(/```[\s\S]*?```/g, ' [代码步骤] ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' [图片] ')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/^[\s>*#`~-]+/gm, '')
    .replace(/[*`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!compact) return '';
  return compact.length > 140 ? `${compact.slice(0, 140)}…` : compact;
}

/** Harness 的公开进展文字：只做轻度压缩，不用过程区的 140 字上限。 */
export function harnessText(raw: string): string {
  const compact = raw
    .replace(/```[\s\S]*?```/g, ' [代码片段] ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' [图片] ')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/^[\s>*#`~-]+/gm, '')
    .replace(/[*`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!compact) return '';
  return compact.length > 600 ? `${compact.slice(0, 600)}…` : compact;
}

export function autoCollapseThinking(turn: ChatTurn): void {
  if (!turn.thinkingTouched) turn.thinkingOpen = false;
}

export function recordProcessNote(turn: ChatTurn, raw: string): void {
  const note = compactProcessText(raw);
  if (!note) return;
  const current = turn.processNotes ?? [];
  if (current[current.length - 1] === note) return;
  turn.processNotes = [...current, note];
  if (turn.processOpen === undefined) turn.processOpen = false;
}

export function demoteDraftToProcess(turn: ChatTurn): void {
  const summary = compactProcessText(turn.text);
  if (summary) recordProcessNote(turn, summary);
  turn.text = '';
  turn.finalized = false;
}

export function isFailedState(state: string): boolean {
  const normalized = state.trim().toUpperCase();
  return Boolean(normalized)
    && !['SUCCESS', 'SUCCEEDED', 'OK', 'DONE', 'COMPLETED', 'RUNNING'].includes(normalized);
}

export function toolActivity(name: string): string {
  const labels: Record<string, string> = {
    execute: '执行命令',
    read_file: '读取文件',
    write_file: '写入文件',
    edit_file: '修改文件',
    list_files: '查看目录',
    glob_files: '查找文件',
    grep_files: '搜索内容',
    web_search: '搜索网页',
    web_fetch: '访问网页',
    memory_search: '检索记忆',
  };
  return labels[name] ?? `调用 ${name}`;
}

export function subagentActivity(name: string): string {
  if (name === 'wait_async_results') return '等待子 Agent 返回结果';
  if (name === 'task_output' || name === 'task_list') return '查看子 Agent 任务';
  return '调度子 Agent';
}

function cloneExecutionSteps(turn: ChatTurn): ExecutionStep[] {
  return (turn.executionSteps ?? []).map((step) => ({
    ...step,
    details: step.details.map((detail) => ({ ...detail })),
  }));
}

/**
 * 追加一个新步骤，并只保留最近 MAX_HARNESS_STEPS 个节点。
 *
 * <p>operationCount 在步骤内保留“总操作数”，这里的 executionStepCount 保留整轮
 * “总步骤数”；DOM 与执行缓存只承载最近一段，完整记录始终在执行链路页。
 */
function appendHarnessStep(
  turn: ChatTurn,
  steps: ExecutionStep[],
  step: ExecutionStep,
): void {
  steps.push(step);
  const previousTotal = turn.executionStepCount ?? (steps.length - 1);
  turn.executionStepCount = previousTotal + 1;
  const overflow = steps.length - MAX_HARNESS_STEPS;
  if (overflow > 0) {
    steps.splice(0, overflow);
    turn.executionStepsOmitted = (turn.executionStepsOmitted ?? 0) + overflow;
  }
  turn.executionSteps = steps;
}

function detailStatus(state: string): ExecutionDetail['status'] {
  const normalized = state.trim().toUpperCase();
  if (normalized === 'CANCELLED' || normalized === 'CANCELED') return 'cancelled';
  if (isFailedState(normalized)) return 'error';
  if (normalized === 'RUNNING') return 'running';
  return 'success';
}

function refreshStepStatus(step: ExecutionStep): void {
  if (step.details.some((detail) => detail.status === 'running')) {
    step.status = 'running';
  } else if (step.details.some((detail) => detail.status === 'error')) {
    step.status = 'error';
  } else if (step.details.some((detail) => detail.status === 'cancelled')) {
    step.status = 'cancelled';
  } else if (step.details.length > 0) {
    step.status = 'done';
  }
}

function appendExecutionStep(turn: ChatTurn, title: string): ExecutionStep {
  const steps = cloneExecutionSteps(turn);
  steps.forEach((step) => { step.open = false; });
  const step: ExecutionStep = {
    id: `exec-${++executionStepCounter}`,
    title: compactProcessText(title),
    details: [],
    operationCount: 0,
    kind: 'task',
    status: 'running',
    open: false,
  };
  appendHarnessStep(turn, steps, step);
  return step;
}

function executionStepTitle(name: string): string {
  if (name === 'agent_send' || name === 'agent_spawn') return '委派子 Agent 处理任务';
  if (name === 'task_output' || name === 'task_list' || name === 'wait_async_results') {
    return '获取子 Agent 执行结果';
  }
  return `准备${toolActivity(name)}`;
}

function firstThinkingTitle(turn: ChatTurn): string {
  const compact = harnessText(turn.thinking);
  if (!compact) return '';
  return compact.length > 120 ? `${compact.slice(0, 120)}…` : compact;
}

export function startExecutionStepFromText(
  turn: ChatTurn,
  explicitTitle?: string,
  fallbackTitle = '继续执行任务',
): void {
  const fromText = explicitTitle === undefined;
  const title = (fromText ? compactProcessText(turn.text) : compactProcessText(explicitTitle ?? ''))
    || fallbackTitle;
  if (fromText && turn.text.trim()) {
    turn.text = '';
    turn.finalized = false;
  }
  appendExecutionStep(turn, title);
}

function harnessStepForAction(
  turn: ChatTurn,
  steps: ExecutionStep[],
  fallbackTitle: string,
): ExecutionStep {
  let current = steps[steps.length - 1];
  const visible = compactProcessText(turn.text);
  if (visible || !current) {
    if (visible) {
      turn.text = '';
      turn.finalized = false;
    }
    steps.forEach((step) => { step.open = false; });
    const firstThought = steps.length === 0 ? firstThinkingTitle(turn) : '';
    current = {
      id: `exec-${++executionStepCounter}`,
      title: visible || firstThought || fallbackTitle,
      details: [],
      operationCount: 0,
      kind: 'task',
      status: 'running',
      open: false,
    };
    appendHarnessStep(turn, steps, current);
  }
  current.status = 'running';
  current.open = false;
  return current;
}

function trimHarnessDetails(step: ExecutionStep): void {
  if (step.details.length <= MAX_HARNESS_STEP_DETAILS) return;
  const recent = step.details.slice(-MAX_HARNESS_STEP_DETAILS);
  step.details = step.details.filter((detail) => (
    detail.status === 'error' || recent.includes(detail)
  ));
}

export function beginHarnessToolDetail(
  turn: ChatTurn,
  callId: string,
  name: string,
  kind: string,
): void {
  const steps = cloneExecutionSteps(turn);
  const current = harnessStepForAction(turn, steps, executionStepTitle(name));
  const initialSummary = kind === 'subagent' ? subagentActivity(name) : toolActivity(name);
  const existing = current.details.findIndex((detail) => detail.id === callId);
  const detail: ExecutionDetail = {
    id: callId,
    kind: kind === 'subagent' ? 'subagent' : 'tool',
    summary: initialSummary,
    status: 'running',
  };
  if (existing >= 0) {
    current.details[existing] = { ...current.details[existing], ...detail };
  } else {
    current.details.push(detail);
    current.operationCount = (current.operationCount ?? 0) + 1;
    trimHarnessDetails(current);
  }
  current.status = 'running';
  current.activity = initialSummary;
  turn.executionSteps = steps;
  turn.activity = initialSummary;
}

export function applyHarnessToolAction(
  turn: ChatTurn,
  callId: string,
  name: string,
  summary: string,
  phase: string,
  state: string,
  kind: string,
): void {
  if (!callId || !summary) return;
  const steps = cloneExecutionSteps(turn);
  let current = steps.find((step) => step.details.some((detail) => detail.id === callId));
  if (!current && (phase || state)) {
    current = harnessStepForAction(turn, steps, executionStepTitle(name || 'execute'));
  }
  if (!current) {
    turn.activity = summary;
    return;
  }
  let detail = current.details.find((item) => item.id === callId);
  if (!detail) {
    detail = {
      id: callId,
      kind: kind === 'subagent' ? 'subagent' : 'tool',
      summary,
      status: 'running',
    };
    current.details.push(detail);
    current.operationCount = (current.operationCount ?? 0) + 1;
  } else {
    detail.summary = summary;
    if (kind === 'subagent') detail.kind = 'subagent';
  }
  const status = detailStatus(state || (phase === 'end' ? 'SUCCESS' : 'RUNNING'));
  detail.status = status;
  trimHarnessDetails(current);
  current.status = 'running';
  refreshStepStatus(current);
  if (status === 'running') {
    current.activity = summary;
    turn.activity = summary;
  } else if (current.details.some((item) => item.status === 'running')) {
    current.activity = summary;
    turn.activity = summary;
  } else {
    current.activity = '';
    turn.activity = '';
  }
  turn.executionSteps = steps;
}

export function finishHarnessToolDetail(turn: ChatTurn, callId: string, state: string): void {
  const steps = cloneExecutionSteps(turn);
  const status = detailStatus(state);
  for (const step of steps) {
    const detail = step.details.find((item) => item.id === callId);
    if (!detail) continue;
    detail.status = status;
    refreshStepStatus(step);
    if (!step.details.some((item) => item.status === 'running')) step.activity = '';
    turn.executionSteps = steps;
    turn.activity = steps.some((item) => item.status === 'running') ? turn.activity : '';
    return;
  }
}

export function updateHarnessSubagentDetail(
  turn: ChatTurn,
  child: string,
  tool: string,
  summary: string,
  state: string,
): void {
  const steps = cloneExecutionSteps(turn);
  let current = [...steps].reverse().find((step) => step.kind === 'subagent');
  if (!current) {
    steps.forEach((step) => { step.open = false; });
    current = {
      id: `exec-${++executionStepCounter}`,
      title: '执行子 Agent 任务',
      details: [],
      operationCount: 0,
      kind: 'subagent',
      status: 'running',
      open: false,
    };
    appendHarnessStep(turn, steps, current);
  }
  const id = `subagent:${child}`;
  const status = detailStatus(state);
  const action = summary || (tool ? `调用 ${tool}` : state === 'RUNNING' ? '思考中' : '整理结果');
  const detail: ExecutionDetail = {
    id,
    kind: 'subagent',
    summary: `子 Agent ${child} · ${action}`,
    status,
  };
  const existing = current.details.findIndex((item) => item.id === id);
  if (existing >= 0) current.details[existing] = detail;
  else {
    current.details.push(detail);
    current.operationCount = (current.operationCount ?? 0) + 1;
    trimHarnessDetails(current);
  }
  current.status = 'running';
  current.open = false;
  turn.executionSteps = steps;
  turn.activity = detail.summary;
}

export function setCurrentExecutionActivity(turn: ChatTurn, activity: string): void {
  const steps = cloneExecutionSteps(turn);
  const current = steps[steps.length - 1];
  if (!current) return;
  current.activity = activity;
  turn.executionSteps = steps;
}

export function closeExecutionSteps(
  turn: ChatTurn,
  outcome: 'success' | 'error' | 'cancelled',
): void {
  const steps = cloneExecutionSteps(turn).map((step) => {
    const details = step.details.map((detail) => (
      detail.status === 'running'
        ? { ...detail, status: outcome === 'success' ? 'success' as const : outcome }
        : detail
    ));
    const status = step.status === 'running'
      ? outcome === 'success' ? 'done' as const : outcome
      : step.status;
    return { ...step, details, status, activity: undefined };
  });
  turn.executionSteps = steps;
}
