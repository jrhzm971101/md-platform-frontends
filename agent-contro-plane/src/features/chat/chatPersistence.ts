import type { ChatConversation, ChatTurn, ExecutionStep } from './model';

const ACTIVE_RUN_PREFIX = 'md-agent-active-run:';
const EXECUTION_CACHE_PREFIX = 'md-agent-execution-steps:';
const EXECUTION_CACHE_MAX_TURNS = 80;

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
}

function activeRunKey(agentId: string): string {
  return `${ACTIVE_RUN_PREFIX}${agentId}`;
}

function executionCacheKey(agentId: string, userId: string, sessionId: string): string {
  return `${EXECUTION_CACHE_PREFIX}${encodeURIComponent(agentId)}:`
    + `${encodeURIComponent(userId)}:${encodeURIComponent(sessionId)}`;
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
  agentId: string,
  userId: string,
  sessionId: string,
): Record<string, StoredExecution> {
  if (!agentId || !userId || !sessionId) return {};
  try {
    const raw = window.sessionStorage.getItem(executionCacheKey(agentId, userId, sessionId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, StoredExecution>;
  } catch {
    return {};
  }
}

export function persistExecutionState(target: ChatConversation, turn: ChatTurn): void {
  if (!turn.harness || !turn.turnId || !turn.executionSteps?.length) return;
  if (!target.agentId || !target.userId || !target.sessionId) return;
  try {
    const key = executionCacheKey(target.agentId, target.userId, target.sessionId);
    const all = readExecutionCache(target.agentId, target.userId, target.sessionId);
    all[turn.turnId] = {
      steps: cloneExecutionStateSteps(turn.executionSteps),
      ...(typeof turn.executionElapsedMs === 'number'
        ? { elapsedMs: turn.executionElapsedMs } : {}),
    };
    const ids = Object.keys(all);
    for (const old of ids.slice(0, Math.max(0, ids.length - EXECUTION_CACHE_MAX_TURNS))) {
      delete all[old];
    }
    window.sessionStorage.setItem(key, JSON.stringify(all));
  } catch {
    // 缓存失败不影响当前实时过程。
  }
}

export function restoreExecutionStates(
  agentId: string,
  userId: string,
  sessionId: string,
  turns: ChatTurn[],
): void {
  const stored = readExecutionCache(agentId, userId, sessionId);
  for (const turn of turns) {
    if (turn.role !== 'assistant' || !turn.turnId) continue;
    const cached = stored[turn.turnId];
    if (!cached || !Array.isArray(cached.steps) || cached.steps.length === 0) continue;
    turn.harness = true;
    turn.executionSteps = cloneExecutionStateSteps(cached.steps);
    turn.executionOpen = false;
    if (typeof cached.elapsedMs === 'number') turn.executionElapsedMs = cached.elapsedMs;
  }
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
