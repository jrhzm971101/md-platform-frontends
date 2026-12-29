import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatConversation, ChatTurn } from './model';
import {
  EXECUTION_PERSIST_INTERVAL_MS,
  flushExecutionStates,
  persistExecutionState,
  restoreExecutionStates,
} from './chatPersistence';

function conversation(): ChatConversation {
  return {
    agentId: 'harness-test',
    sessionId: 'session-1',
    userId: 'admin',
    turns: [],
    sending: true,
    loadingHistory: false,
    loadingEarlier: false,
    restoring: false,
    hasMoreHistory: false,
    historyOffset: 0,
    oldestHistoryMessageId: '',
    error: '',
  };
}

function runningTurn(): ChatTurn {
  return {
    id: 'a-1',
    role: 'assistant',
    harness: true,
    text: '',
    thinking: '',
    thinkingOpen: false,
    thinkingTouched: false,
    activity: '',
    runId: 'run-1',
    turnId: 'turn-1',
    status: 'streaming',
    error: '',
    executionStepCount: 1,
    executionSteps: [{
      id: 'exec-1',
      title: '执行命令',
      operationCount: 1,
      status: 'running',
      open: false,
      details: [{ id: 'call-1', kind: 'tool', summary: '执行命令', status: 'running' }],
    }],
  };
}

describe('chatPersistence 执行步骤节流', () => {
  afterEach(() => {
    flushExecutionStates();
    vi.useRealTimers();
    window.sessionStorage.clear();
  });

  it('运行中多次进度只按 1 秒节流写入最新状态', () => {
    vi.useFakeTimers();
    const target = conversation();
    const turn = runningTurn();
    const key = 'md-agent-execution-steps:harness-test:admin:session-1';
    const baselineTimers = vi.getTimerCount();

    persistExecutionState(target, turn);
    turn.executionSteps![0].details.push({
      id: 'call-2', kind: 'tool', summary: '读取文件', status: 'running',
    });
    turn.executionSteps![0].operationCount = 2;
    persistExecutionState(target, turn);

    expect(window.sessionStorage.getItem(key)).toBeNull();
    expect(vi.getTimerCount()).toBe(baselineTimers + 1);
    vi.advanceTimersByTime(EXECUTION_PERSIST_INTERVAL_MS);

    const stored = JSON.parse(window.sessionStorage.getItem(key) ?? '{}');
    expect(stored['turn-1'].steps[0].details).toHaveLength(2);
    expect(stored['turn-1'].steps[0].operationCount).toBe(2);
  });

  it('终态立即落盘并恢复真实总步数与折叠步数', () => {
    vi.useFakeTimers();
    const target = conversation();
    const turn = runningTurn();
    const baselineTimers = vi.getTimerCount();
    turn.executionStepCount = 25;
    turn.executionStepsOmitted = 5;

    persistExecutionState(target, turn);
    expect(vi.getTimerCount()).toBe(baselineTimers + 1);
    persistExecutionState(target, turn, true);
    const key = 'md-agent-execution-steps:harness-test:admin:session-1';
    const stored = JSON.parse(window.sessionStorage.getItem(key) ?? '{}');
    expect(stored['turn-1'].steps).toHaveLength(1);

    const restored: ChatTurn = {
      ...runningTurn(),
      executionSteps: undefined,
      executionStepCount: undefined,
      executionStepsOmitted: undefined,
      turnId: 'turn-1',
    };
    restoreExecutionStates('harness-test', 'admin', 'session-1', [restored]);
    expect(restored.executionSteps).toHaveLength(1);
    expect(restored.executionStepCount).toBe(25);
    expect(restored.executionStepsOmitted).toBe(5);
  });

  it('旧版超长缓存恢复时也会裁剪到最近上限', () => {
    const key = 'md-agent-execution-steps:harness-test:admin:session-1';
    const steps = Array.from({ length: 25 }, (_, index) => ({
      id: `legacy-${index + 1}`,
      title: `旧步骤 ${index + 1}`,
      details: [],
      status: 'done',
      open: false,
    }));
    window.sessionStorage.setItem(key, JSON.stringify({
      'turn-legacy': { steps },
    }));
    const restored: ChatTurn = {
      ...runningTurn(),
      turnId: 'turn-legacy',
      executionSteps: undefined,
    };

    restoreExecutionStates('harness-test', 'admin', 'session-1', [restored]);

    expect(restored.executionSteps).toHaveLength(20);
    expect(restored.executionSteps?.[0].title).toBe('旧步骤 6');
    expect(restored.executionStepsOmitted).toBe(5);
    expect(restored.executionStepCount).toBe(25);
  });
});
