import type { ChatConversation, ChatTurn, ExecutionStep } from './model';
import { MAX_HARNESS_STEPS } from './chatExecutionSteps';

const ACTIVE_RUN_PREFIX = 'md-agent-active-run:';
const EXECUTION_CACHE_PREFIX = 'md-agent-execution-steps:';
const EXECUTION_CACHE_MAX_TURNS = 80;
export const EXECUTION_PERSIST_INTERVAL_MS = 1_000;

export interface PersistedActiveRun {
  runId: string;
  sessionId: string;
  userId: string;
  userText: string;
  turnId: string;
  /** 创建这一轮时固化的 Agent 模式，避免刷新后 Agent 列表还没回来时错判。 */
  harness: boolean;
}

interface StoredExecution {
  steps: ExecutionStep[];
  elapsedMs?: number;
  stepCount?: number;
  stepsOmitted?: number;
}

interface PendingExecutionWrite {
  cacheKey: string;
  turn: ChatTurn;
}

const pendingExecutionWrites = new Map<string, PendingExecutionWrite>();
const executionPersistTimers = new Map<string, ReturnType<typeof setTimeout>>();

function activeRunKey(agentId: string): string {
  return `${ACTIVE_RUN_PREFIX}${agentId}`;
}

function executionCacheKey(agentId: string, userId: string, sessionId: string): string {
  return `${EXECUTION_CACHE_PREFIX}${encodeURIComponent(agentId)}:`
    + `${encodeURIComponent(userId)}:${encodeURIComponent(sessionId)}`;
}

function pendingExecutionKey(target: ChatConversation, turn: ChatTurn): string {
  return `${executionCacheKey(target.agentId, target.userId, target.sessionId)}|${turn.turnId ?? ''}`;
}

function runIdOf(turn: ChatTurn): string {
  return turn.continuationRunId || turn.runId;
}

function cloneExecutionStateSteps(steps: ExecutionStep[]): ExecutionStep[] {
  return steps.map((step) => ({
    ...step,
    details: step.details.map((detail) => ({ ...detail })),
  }));
}

export function readPersistedRun(agentId: string): PersistedActiveRun | null {
  try {
    const raw = window.sessionStorage.getItem(activeRunKey(agentId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedActiveRun>;
    if (typeof parsed.runId !== 'string' || !parsed.runId
        || typeof parsed.sessionId !== 'string' || !parsed.sessionId) {
      return null;
    }
    return {
      runId: parsed.runId,
      sessionId: parsed.sessionId,
      userId: typeof parsed.userId === 'string' ? parsed.userId : '',
      userText: typeof parsed.userText === 'string' ? parsed.userText : '',
      turnId: typeof parsed.turnId === 'string' ? parsed.turnId : '',
      harness: parsed.harness === true,
    };
  } catch {
    return null;
  }
}

/** 当前 agent 是否还有未收口的后台 run；有则交给 restoreActiveRun 接管。 */
export function hasPersistedActiveRun(agentId: string): boolean {
  return Boolean(agentId) && readPersistedRun(agentId) !== null;
}

export function writePersistedRun(agentId: string, state: PersistedActiveRun): void {
  try {
    window.sessionStorage.setItem(activeRunKey(agentId), JSON.stringify(state));
  } catch {
    // sessionStorage 不可用时不影响当前页面内的对话。
  }
}

export function clearPersistedRun(agentId: string, runId?: string): void {
  try {
    if (runId) {
      const current = readPersistedRun(agentId);
      if (current && current.runId !== runId) return;
    }
    window.sessionStorage.removeItem(activeRunKey(agentId));
  } catch {
    // 存储被禁用时没有可清理的数据。
  }
}

function readExecutionCache(
  cacheKey: string,
): Record<string, StoredExecution> {
  try {
    const raw = window.sessionStorage.getItem(cacheKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, StoredExecution>;
  } catch {
    return {};
  }
}

function writeExecutionState(cacheKey: string, turn: ChatTurn): void {
  if (!turn.harness || !turn.turnId || !turn.executionSteps?.length) return;
  try {
    const all = readExecutionCache(cacheKey);
    all[turn.turnId] = {
      steps: cloneExecutionStateSteps(turn.executionSteps),
      ...(typeof turn.executionStepCount === 'number'
        ? { stepCount: turn.executionStepCount } : {}),
      ...(typeof turn.executionStepsOmitted === 'number'
        ? { stepsOmitted: turn.executionStepsOmitted } : {}),
      ...(typeof turn.executionElapsedMs === 'number'
        ? { elapsedMs: turn.executionElapsedMs } : {}),
    };
    const ids = Object.keys(all);
    for (const old of ids.slice(0, Math.max(0, ids.length - EXECUTION_CACHE_MAX_TURNS))) {
      delete all[old];
    }
    window.sessionStorage.setItem(cacheKey, JSON.stringify(all));
  } catch {
    // 缓存失败不影响当前实时过程。
  }
}

function flushPendingExecutionWrite(key: string): void {
  const timer = executionPersistTimers.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    executionPersistTimers.delete(key);
  }
  const pending = pendingExecutionWrites.get(key);
  if (!pending) return;
  pendingExecutionWrites.delete(key);
  writeExecutionState(pending.cacheKey, pending.turn);
}

/**
 * 保存 Harness 执行步骤缓存。
 *
 * <p>运行中的 tool/tool_action/subagent_progress 可能非常密集；如果每个事件都同步
 * 读改写整份 sessionStorage，长任务越跑越卡。这里把运行态写入节流到 1 秒一次，
 * 终态（final/done/error/cancel）立即落盘，刷新或切页最多损失不到 1 秒的过程显示。
 */
export function persistExecutionState(
  target: ChatConversation,
  turn: ChatTurn,
  immediate = false,
): void {
  if (!turn.harness || !turn.turnId || !turn.executionSteps?.length) return;
  if (!target.agentId || !target.userId || !target.sessionId) return;
  const cacheKey = executionCacheKey(target.agentId, target.userId, target.sessionId);
  const key = pendingExecutionKey(target, turn);
  pendingExecutionWrites.set(key, { cacheKey, turn });
  if (immediate) {
    flushPendingExecutionWrite(key);
    return;
  }
  if (executionPersistTimers.has(key)) return;
  executionPersistTimers.set(key, setTimeout(() => {
    flushPendingExecutionWrite(key);
  }, EXECUTION_PERSIST_INTERVAL_MS));
}

/** 页面隐藏/卸载前把尚未到节流点的运行态步骤写入 sessionStorage。 */
export function flushExecutionStates(): void {
  for (const key of [...pendingExecutionWrites.keys()]) {
    flushPendingExecutionWrite(key);
  }
}

export function restoreExecutionStates(
  agentId: string,
  userId: string,
  sessionId: string,
  turns: ChatTurn[],
): void {
  if (!agentId || !userId || !sessionId) return;
  const stored = readExecutionCache(executionCacheKey(agentId, userId, sessionId));
  for (const turn of turns) {
    if (turn.role !== 'assistant' || !turn.turnId) continue;
    const cached = stored[turn.turnId];
    if (!cached || !Array.isArray(cached.steps) || cached.steps.length === 0) continue;
    const legacyOmitted = Math.max(0, cached.steps.length - MAX_HARNESS_STEPS);
    const retainedSteps = legacyOmitted > 0
      ? cached.steps.slice(-MAX_HARNESS_STEPS) : cached.steps;
    const omitted = (cached.stepsOmitted ?? 0) + legacyOmitted;
    turn.harness = true;
    turn.executionSteps = cloneExecutionStateSteps(retainedSteps);
    turn.executionStepCount = typeof cached.stepCount === 'number'
      ? cached.stepCount : omitted + retainedSteps.length;
    turn.executionStepsOmitted = omitted;
    turn.executionOpen = false;
    if (typeof cached.elapsedMs === 'number') turn.executionElapsedMs = cached.elapsedMs;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushExecutionStates);
}

export function rememberActiveRun(target: ChatConversation, turn: ChatTurn): void {
  const runId = runIdOf(turn);
  if (!runId || !target.agentId || !target.sessionId) return;
  const at = target.turns.indexOf(turn);
  let userText = '';
  for (let i = at - 1; i >= 0; i -= 1) {
    if (target.turns[i].role === 'user') {
      userText = target.turns[i].text;
      break;
    }
  }
  writePersistedRun(target.agentId, {
    runId,
    sessionId: target.sessionId,
    userId: target.userId,
    userText,
    turnId: turn.turnId ?? '',
    harness: Boolean(turn.harness),
  });
}
