/*
 * 对话状态机的单测。
 *
 * 为什么把 streamChat 换成可控的假实现，而不是打真后端：
 * 这一层要钉的是「一串帧进来之后，页面状态该长成什么样」——
 * 尤其是思考区的自动展开 / 收起，它依赖「帧到达的顺序」这个时序。
 * 真后端每次回答的内容与时序都不一样，靠它测不出「正文首字到达时思考区必须收起」
 * 这种确定性规则；而假实现可以把帧捏在手里，一条一条地喂。
 *
 * 真后端联调由页面本身承担（本项目的对话页始终打真后端，没有 mock 开关）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

/*
 * 帧的投放窗口。
 *
 * 假实现不自己回放帧，而是把 onFrame 交出来（emit），由用例决定什么时候喂哪一帧 ——
 * 这样才能在「流还没结束」的中间态上做断言。hold() 是让流正常收口，
 * 不调用的话 send() 会一直挂着。
 */
const harness = vi.hoisted(() => ({
  emit: null as null | ((frame: unknown) => void),
  hold: null as null | (() => void),
  /** 让这一轮对话以失败收场（用例决定失败原因），用来验错误文案的落点。 */
  fail: null as null | ((cause: unknown) => void),
  userId: '',
}));

const confirmHarness = vi.hoisted(() => ({
  emit: null as null | ((frame: unknown) => void),
  hold: null as null | (() => void),
  fail: null as null | ((cause: unknown) => void),
  decisions: null as null | Array<{ toolCallId: string; approved: boolean }>,
  confirmationId: '',
}));

const runHarness = vi.hoisted(() => ({
  emit: null as null | ((frame: unknown) => void),
  hold: null as null | (() => void),
  fail: null as null | ((cause: unknown) => void),
  calls: [] as Array<[string, string]>,
}));

const executionHarness = vi.hoisted(() => ({
  status: 'DONE',
  terminal: true,
}));

const cancelHarness = vi.hoisted(() => ({
  calls: [] as Array<[string, string, string]>,
  status: 'CANCEL_REQUESTED',
}));

const adminApprovalHarness = vi.hoisted(() => ({
  calls: [] as Array<{ confirmationId: string; decisions: unknown[]; note?: string }>,
}));

vi.mock('@/api/platformGovernance', () => ({
  platformGovernanceApi: {
    decideToolApproval: (
      confirmationId: string,
      decisions: unknown[],
      note?: string,
    ) => {
      adminApprovalHarness.calls.push({ confirmationId, decisions, note });
      return Promise.resolve({
        confirmationId,
        status: 'ACCEPTED',
        decision: 'APPROVED',
        resumeStatus: 'SCHEDULED',
        message: '审批已提交，Agent 将在后台继续执行',
      });
    },
  },
}));

vi.mock('./api', () => ({
  parseChatArtifact: (value: unknown) => (
    typeof value === 'object' && value !== null
      && typeof (value as Record<string, unknown>).artifactId === 'string'
      ? value
      : null
  ),
  streamChat: (
    _agentId: string,
    _message: string,
    _attachments: unknown[],
    _sessionId: string,
    userId: string,
    onFrame: (frame: unknown) => void,
    signal?: AbortSignal,
  ) => new Promise<void>((resolve, reject) => {
    harness.emit = onFrame;
    harness.hold = resolve;
    harness.fail = reject;
    harness.userId = userId;
    signal?.addEventListener('abort', () => {
      const aborted = new Error('aborted');
      aborted.name = 'AbortError';
      reject(aborted);
    });
  }),
  streamConfirm: (
    _agentId: string,
    confirmationId: string,
    _sessionId: string,
    _userId: string,
    decisions: Array<{ toolCallId: string; approved: boolean }>,
    onFrame: (frame: unknown) => void,
    signal?: AbortSignal,
  ) => new Promise<void>((resolve, reject) => {
    confirmHarness.emit = onFrame;
    confirmHarness.hold = resolve;
    confirmHarness.fail = reject;
    confirmHarness.decisions = decisions;
    confirmHarness.confirmationId = confirmationId;
    signal?.addEventListener('abort', () => {
      const aborted = new Error('aborted');
      aborted.name = 'AbortError';
      reject(aborted);
    });
  }),
  streamRun: (
    agentId: string,
    runId: string,
    onFrame: (frame: unknown) => void,
    signal?: AbortSignal,
  ) => new Promise<void>((resolve, reject) => {
    runHarness.calls.push([agentId, runId]);
    runHarness.emit = onFrame;
    runHarness.hold = resolve;
    runHarness.fail = reject;
    signal?.addEventListener('abort', () => {
      const aborted = new Error('aborted');
      aborted.name = 'AbortError';
      reject(aborted);
    });
  }),
  fetchRunExecution: (agentId: string, runId: string) => Promise.resolve({
    runId,
    agentId,
    userId: 'console',
    sessionId: 's',
    status: executionHarness.status,
    statusReason: null,
    ownerInstance: 'owner',
    cancelRequestedAtMs: null,
    leaseExpiresAtMs: null,
    terminal: executionHarness.terminal,
    cancellable: false,
  }),
  cancelChatRun: (agentId: string, runId: string, userId: string) => {
    cancelHarness.calls.push([agentId, runId, userId]);
    return Promise.resolve({
      runId,
      agentId,
      userId,
      sessionId: 's',
      status: cancelHarness.status,
      statusReason: null,
      ownerInstance: 'owner',
      cancelRequestedAtMs: Date.now(),
      leaseExpiresAtMs: null,
      terminal: cancelHarness.status === 'CANCELLED',
      cancellable: cancelHarness.status === 'RUNNING' || cancelHarness.status === 'WAITING_APPROVAL',
    });
  },
}));

/*
 * 会话回放的取数也换成可控的假实现，理由与上面那条一样：
 * 这一层要钉的是"点开一条历史会话之后，会话状态该长成什么样"，
 * 而不是"后端那个接口通不通"。取数与映射本身的正确性由 history.test.ts 与
 * routes.smoke.test.ts 的端到端那条覆盖。
 */
const historyHarness = vi.hoisted(() => ({
  load: null as null | ((agentId: string, userId: string, sessionId: string) => Promise<ChatTurn[]>),
  page: null as null | ((
    agentId: string,
    userId: string,
    sessionId: string,
    options: Record<string, unknown>,
  ) => Promise<{
    turns: ChatTurn[];
    hasMore: boolean;
    oldestMessageId: string | null;
    messageCount: number;
  }>),
  calls: [] as Array<[string, string, string]>,
}));

vi.mock('./history', () => ({
  CHAT_HISTORY_PAGE_SIZE: 20,
  loadConversation: (agentId: string, userId: string, sessionId: string) => {
    historyHarness.calls.push([agentId, userId, sessionId]);
    return historyHarness.load!(agentId, userId, sessionId);
  },
  loadConversationPage: async (
    agentId: string,
    userId: string,
    sessionId: string,
    options: Record<string, unknown>,
  ) => {
    historyHarness.calls.push([agentId, userId, sessionId]);
    if (historyHarness.page) return historyHarness.page(agentId, userId, sessionId, options);
    const turns = await historyHarness.load!(agentId, userId, sessionId);
    return {
      turns,
      hasMore: false,
      oldestMessageId: null,
      messageCount: turns.length,
    };
  },
}));
const sessionHarness = vi.hoisted(() => ({
  runs: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/api/sessions', () => ({
  fetchSessionDetail: (userId: string, sessionId: string) => Promise.resolve({
    userId,
    sessionId,
    runs: sessionHarness.runs.map((run) => ({ ...run })),
    states: [],
  }),
}));

import { ApiError } from '@/lib/apiClient';
import { useChat } from './useChat';
import type { ChatFrame, ChatFrameType, ChatTurn } from './model';

function frame(type: ChatFrameType, data: Record<string, unknown> = {}): ChatFrame {
  return { type, data };
}

/*
 * 每个用例用一个新 agentId。
 * 会话仓库是模块级的（切 agent 要能切回来，见 useChat.ts 的说明），
 * 所以同一个 agentId 在用例之间会留状态 —— 换 id 比清理更不容易漏。
 */
let agentSeq = 0;
function newAgent(): string {
  agentSeq += 1;
  return `agent-${agentSeq}`;
}

/** 起一轮对话但不等它结束，把控制权交回用例。 */
async function startTurn(agentId: string) {
  const chat = useChat(() => agentId);
  const pending = chat.send('你好');
  await nextTick();
  return { chat, pending };
}

async function startHarnessTurn(agentId: string) {
  const chat = useChat(() => agentId, { harness: () => true });
  const pending = chat.send('你好');
  await nextTick();
  return { chat, pending };
}

/** 喂一帧并等 Vue 把响应式更新刷完。 */
async function feed(f: ChatFrame): Promise<void> {
  harness.emit?.(f);
  if (f.type === 'delta' || f.type === 'thinking') {
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  await nextTick();
}

function reply(chat: ReturnType<typeof useChat>): ChatTurn {
  const turn = chat.turns.value.find((t) => t.role === 'assistant');
  if (!turn) throw new Error('没有 assistant 消息');
  return turn;
}

describe('useChat 帧落地', () => {
  it('发送对话时使用当前登录用户名，而不是固定 console', async () => {
    localStorage.setItem('md.user', JSON.stringify({ username: 'admin' }));
    try {
      const { pending } = await startTurn(newAgent());
      expect(harness.userId).toBe('admin');
      harness.hold?.();
      await pending;
    } finally {
      localStorage.removeItem('md.user');
    }
  });

  it('连续正文增量合并后再落成响应式更新', async () => {
    const { chat, pending } = await startTurn(newAgent());
    harness.emit?.(frame('run', { sessionId: 's', userId: 'console', runId: 'r' }));
    harness.emit?.(frame('delta', { text: '第一段' }));
    harness.emit?.(frame('delta', { text: '第二段' }));

    expect(reply(chat).text).toBe('');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(reply(chat).text).toBe('第一段第二段');

    harness.emit?.(frame('done', { status: 'DONE' }));
    harness.hold?.();
    await pending;
  });

  it('run 帧回填会话键、生效用户与 runId', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('run', {
      sessionId: 'console-abc', userId: 'console', runId: 'mub0hii7-psy1xp',
    }));

    expect(chat.sessionId.value).toBe('console-abc');
    expect(chat.userId.value).toBe('console');
    expect(reply(chat).runId).toBe('mub0hii7-psy1xp');

    harness.hold?.();
    await pending;
  });

  it('artifact 按 id 去重并挂在当前回答，保留服务端 turnId', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('run', {
      sessionId: 'console-artifact', userId: 'console', runId: 'run-1', turnId: 'turn-1',
    }));
    const artifact = {
      artifactId: 'art-1',
      turnId: 'turn-1',
      fileName: '清单.csv',
      mimeType: 'text/csv; charset=utf-8',
      sizeBytes: 12,
      sha256: 'abc',
      status: 'READY',
      downloadUrl: '/api/agents/demo/chat/artifacts/art-1/download',
    };
    await feed(frame('artifact', artifact));
    await feed(frame('artifact', artifact));

    const turn = reply(chat);
    expect(turn.turnId).toBe('turn-1');
    expect(turn.artifacts).toHaveLength(1);
    expect(turn.artifacts?.[0].artifactId).toBe('art-1');

    harness.hold?.();
    await pending;
  });

  it('delta 只是低亮度临时文字，只有 final 才确认正式答案', async () => {
    const { chat, pending } = await startTurn(newAgent());
    harness.emit?.(frame('delta', { text: '模型过程文字' }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(reply(chat).text).toBe('模型过程文字');
    expect(reply(chat).finalized).toBe(false);
    reply(chat).thinkingOpen = true;
    reply(chat).processOpen = true;
    reply(chat).thinking = '内部推理';

    harness.emit?.(frame('final', { text: '这是最终结论' }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(reply(chat).text).toBe('这是最终结论');
    expect(reply(chat).finalized).toBe(true);
    expect(reply(chat).thinkingOpen).toBe(false);
    expect(reply(chat).processOpen).toBe(false);
    expect(reply(chat).thinking).toBe('内部推理');
    expect(reply(chat).processNotes).toContain('模型过程文字');

    harness.hold?.();
    await pending;
  });

  it('工具调用前的临时文字收进折叠过程，不混入最终结论', async () => {
    const { chat, pending } = await startTurn(newAgent());
    harness.emit?.(frame('delta', { text: '我先检查 Pod 状态' }));
    harness.emit?.(frame('tool', { name: 'k8s_check', phase: 'start' }));
    harness.emit?.(frame('tool', {
      name: 'k8s_check', phase: 'end', state: 'SUCCESS',
    }));
    await new Promise((resolve) => setTimeout(resolve, 60));

    const turn = reply(chat);
    expect(turn.text).toBe('');
    expect(turn.processNotes).toEqual(['我先检查 Pod 状态']);
    expect(turn.processOpen).toBe(false);

    harness.emit?.(frame('final', { text: '最终结论' }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(reply(chat).text).toBe('最终结论');
    expect(reply(chat).finalized).toBe(true);

    harness.hold?.();
    await pending;
  });

  it('子 Agent 只显示调度关键节点，不把子 Agent 结果全文放进对话', async () => {
    const { chat, pending } = await startTurn(newAgent());
    harness.emit?.(frame('tool', {
      name: 'agent_spawn', phase: 'start', kind: 'subagent',
    }));
    harness.emit?.(frame('tool', {
      name: 'agent_spawn', phase: 'end', state: 'SUCCESS', kind: 'subagent',
    }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(reply(chat).processNotes).toEqual(['子 Agent 任务已完成']);

    harness.emit?.(frame('final', { text: '主 Agent 汇总后的最终结论' }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(reply(chat).text).toBe('主 Agent 汇总后的最终结论');
    expect(reply(chat).processNotes?.join('')).not.toContain('子 Agent 内部全文');

    harness.hold?.();
    await pending;
  });

  it('Harness 用轻量过程文字展示公开进展，不截断为六条且不展示成功工具结果', async () => {
    const { chat, pending } = await startHarnessTurn(newAgent());
    for (let index = 0; index < 8; index += 1) {
      harness.emit?.(frame('delta', { text: `第 ${index + 1} 步：处理数据` }));
      harness.emit?.(frame('tool', {
        name: 'execute', callId: `call-${index + 1}`, phase: 'start', kind: 'tool',
      }));
      harness.emit?.(frame('tool', {
        name: 'execute', callId: `call-${index + 1}`, phase: 'end',
        state: 'SUCCESS', kind: 'tool',
      }));
    }
    harness.emit?.(frame('final', { text: '最终结论' }));
    harness.emit?.(frame('done', { status: 'DONE', elapsedMs: 166000 }));
    await new Promise((resolve) => setTimeout(resolve, 60));

    const turn = reply(chat);
    expect(turn.harness).toBe(true);
    expect(turn.processNotes).toEqual([]);
    expect(turn.executionSteps).toHaveLength(8);
    expect(turn.executionSteps?.[0].title).toContain('第 1 步');
    expect(turn.executionSteps?.[0].open).toBe(false);
    expect(turn.executionSteps?.[7].details[0]).toMatchObject({
      summary: '执行命令',
      status: 'success',
    });
    expect(turn.executionSteps?.[7].status).toBe('done');
    expect(turn.text).toBe('最终结论');
    expect(turn.executionOpen).toBe(false);
    expect(turn.executionElapsedMs).toBe(166000);

    harness.hold?.();
    await pending;
  });

  it('Harness 将工具动作摘要输出为浅色过程文字', async () => {
    const { chat, pending } = await startHarnessTurn(newAgent());
    harness.emit?.(frame('tool', {
      name: 'read_file', callId: 'read-1', phase: 'start', kind: 'tool',
    }));
    harness.emit?.(frame('tool_action', {
      callId: 'read-1', name: 'read_file', summary: '读取文件：AGENTS.md',
    }));
    await nextTick();
    const running = reply(chat);
    expect(running.executionSteps?.[0].title).toBe('准备读取文件');
    expect(running.executionSteps?.[0].details[0].summary).toBe('读取文件：AGENTS.md');
    expect(running.executionSteps?.[0].activity).toBe('读取文件：AGENTS.md');
    expect(running.activity).toBe('读取文件：AGENTS.md');

    harness.emit?.(frame('tool', {
      name: 'read_file', callId: 'read-1', phase: 'end', state: 'SUCCESS', kind: 'tool',
    }));
    await nextTick();
    expect(reply(chat).executionSteps?.[0].details[0].summary).toBe('读取文件：AGENTS.md');
    expect(reply(chat).executionSteps?.[0].activity).toBe('');
    expect(reply(chat).activity).toBe('');

    harness.emit?.(frame('done', { status: 'DONE' }));
    harness.hold?.();
    await pending;
  });

  it('Harness 关键动作可由 tool_action 独立建步骤，并按阶段合并而不是逐命令建节点', async () => {
    const { chat, pending } = await startHarnessTurn(newAgent());
    harness.emit?.(frame('tool_action', {
      callId: 'build-1', name: 'execute', summary: '执行命令：mvn test',
      phase: 'start', state: 'RUNNING', kind: 'tool', atMs: Date.now(),
    }));
    harness.emit?.(frame('tool_action', {
      callId: 'build-1', name: 'execute', summary: '执行命令：mvn test',
      phase: 'end', state: 'SUCCESS', kind: 'tool', atMs: Date.now(),
    }));
    harness.emit?.(frame('tool_action', {
      callId: 'push-1', name: 'git-push', summary: '推送分支 feature/demo',
      phase: 'start', state: 'RUNNING', kind: 'tool', atMs: Date.now(),
    }));
    harness.emit?.(frame('tool_action', {
      callId: 'push-1', name: 'git-push', summary: '推送分支 feature/demo',
      phase: 'end', state: 'SUCCESS', kind: 'tool', atMs: Date.now(),
    }));
    await nextTick();

    const turn = reply(chat);
    expect(turn.executionSteps).toHaveLength(1);
    expect(turn.executionSteps?.[0].open).toBe(false);
    expect(turn.executionSteps?.[0].operationCount).toBe(2);
    expect(turn.executionSteps?.[0].details).toHaveLength(2);
    expect(turn.executionSteps?.[0].details[0]).toMatchObject({
      summary: '执行命令：mvn test',
      status: 'success',
    });

    harness.emit?.(frame('done', { status: 'DONE' }));
    harness.hold?.();
    await pending;
  });

  it('Harness 单步骤只保留有限的关键详情，其余折叠为操作计数', async () => {
    const { chat, pending } = await startHarnessTurn(newAgent());
    for (let index = 0; index < 15; index += 1) {
      const callId = `write-${index}`;
      harness.emit?.(frame('tool_action', {
        callId, name: 'write_file', summary: `写入文件：Demo${index}.java`,
        phase: 'start', state: 'RUNNING', kind: 'tool', atMs: Date.now(),
      }));
      harness.emit?.(frame('tool_action', {
        callId, name: 'write_file', summary: `写入文件：Demo${index}.java`,
        phase: 'end', state: 'SUCCESS', kind: 'tool', atMs: Date.now(),
      }));
    }
    await nextTick();

    const step = reply(chat).executionSteps?.[0];
    expect(reply(chat).executionSteps).toHaveLength(1);
    expect(step?.operationCount).toBe(15);
    expect(step?.details.length).toBeLessThanOrEqual(12);
    expect(step?.open).toBe(false);

    harness.emit?.(frame('done', { status: 'DONE' }));
    harness.hold?.();
    await pending;
  });

  it('Harness 单轮只保留最近的有限步骤，但总步数仍按真实数量统计', async () => {
    const { chat, pending } = await startHarnessTurn(newAgent());
    for (let index = 1; index <= 25; index += 1) {
      harness.emit?.(frame('delta', { text: `第 ${index} 步：处理数据` }));
      harness.emit?.(frame('tool', {
        name: 'execute', callId: `bounded-${index}`, phase: 'start', kind: 'tool',
      }));
    }
    await nextTick();

    const turn = reply(chat);
    expect(turn.executionSteps).toHaveLength(20);
    expect(turn.executionStepCount).toBe(25);
    expect(turn.executionStepsOmitted).toBe(5);
    expect(turn.executionSteps?.[0].title).toContain('第 6 步');
    expect(turn.executionSteps?.at(-1)?.title).toContain('第 25 步');

    harness.emit?.(frame('done', { status: 'DONE' }));
    harness.hold?.();
    await pending;
  });

  it('Harness 首轮思考会压缩成第一步标题', async () => {
    const { chat, pending } = await startHarnessTurn(newAgent());
    const thought = '先确认当前环境配置，再读取部署文件并核对服务状态。'.repeat(4);
    harness.emit?.(frame('thinking', { text: thought }));
    harness.emit?.(frame('tool', {
      name: 'read_file', callId: 'first-thought', phase: 'start', kind: 'tool',
    }));
    await new Promise((resolve) => setTimeout(resolve, 60));

    const step = reply(chat).executionSteps?.[0];
    expect(step?.title).toContain('先确认当前环境配置');
    expect(step?.title.length).toBeLessThanOrEqual(121);

    harness.emit?.(frame('done', { status: 'DONE' }));
    harness.hold?.();
    await pending;
  });

  it('Harness 子 Agent 只更新当前动作，失败时记录关键错误', async () => {
    const { chat, pending } = await startHarnessTurn(newAgent());
    harness.emit?.(frame('subagent_progress', {
      agentId: 'workwx_doc_agent', iteration: 9, phase: 'tool',
      tool: 'smartsheet_records_delete', summary: '删除旧数据',
      state: 'BUSINESS_ERROR', atMs: Date.now(),
    }));
    harness.emit?.(frame('subagent_progress', {
      agentId: 'workwx_contact_agent', iteration: 10, phase: 'tool',
      tool: 'smartsheet_records_list', summary: '读取表格',
      state: 'RUNNING', atMs: Date.now(),
    }));
    await nextTick();
    const running = reply(chat);
    expect(running.activity).toContain('workwx_contact_agent');
    expect(running.activity).toContain('读取表格');
    expect(running.executionSteps).toHaveLength(1);
    expect(running.executionSteps?.[0].details[0].status).toBe('error');
    expect(running.executionSteps?.[0].details[1].summary).toContain('读取表格');

    harness.emit?.(frame('done', { status: 'DONE' }));
    harness.hold?.();
    await pending;
  });

  it('Harness 工具失败会记录关键错误，停止后保留已输出过程', async () => {
    const { chat, pending } = await startHarnessTurn(newAgent());
    harness.emit?.(frame('delta', { text: '准备写入一批数据' }));
    harness.emit?.(frame('tool', {
      name: 'write_file', callId: 'w-stop', phase: 'start', kind: 'tool',
    }));
    harness.emit?.(frame('tool', {
      name: 'write_file', callId: 'w-stop', phase: 'end', state: 'ERROR', kind: 'tool',
    }));
    await nextTick();
    expect(reply(chat).executionSteps?.[0].title).toBe('准备写入一批数据');
    expect(reply(chat).executionSteps?.[0].details[0]).toMatchObject({
      summary: '写入文件',
      status: 'error',
    });

    await chat.stop();
    await pending;
    expect(reply(chat).status).toBe('cancelled');
    expect(reply(chat).executionSteps?.[0].details[0].status).toBe('error');
  });

  it('思考增量累加到 thinking，但过程默认折叠为低亮度旁注', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('thinking', { text: '先看' }));
    await feed(frame('thinking', { text: '再看' }));

    const turn = reply(chat);
    expect(turn.thinking).toBe('先看再看');
    expect(turn.thinkingOpen).toBe(false);

    harness.hold?.();
    await pending;
  });

  it('临时正文到达时思考区保持折叠，不把过程铺到主阅读区', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('thinking', { text: '先看' }));
    await feed(frame('delta', { text: '答案' }));

    expect(reply(chat).thinkingOpen).toBe(false);

    harness.hold?.();
    await pending;
  });

  /*
   * 这条是「用户动手了」的分支：他刚把思考区展开，正文就在这时开始到达。
   * 自动规则必须让位，否则页面会在用户眼皮底下把他刚展开的东西收回去 ——
   * 那种「点了没用」的感觉比自动收起本身更糟。
   */
  it('用户手动展开过的思考区，正文到达也不会被自动收起', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('thinking', { text: '先看' }));

    const turn = reply(chat);
    // 模拟点击折叠头：先把自动收起触发一次（让它变成收起态），再手动展开
    turn.thinkingTouched = true;
    turn.thinkingOpen = true;

    await feed(frame('delta', { text: '答案' }));

    expect(turn.thinkingOpen).toBe(true);

    harness.hold?.();
    await pending;
  });

  it('done 帧即使没有正文也会收起思考区', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('thinking', { text: '想完就停了' }));
    await feed(frame('done', { status: 'DONE' }));

    const turn = reply(chat);
    expect(turn.status).toBe('done');
    expect(turn.thinkingOpen).toBe(false);

    harness.hold?.();
    await pending;
  });
});

describe('useChat 动作提示', () => {
  it('tool 帧给活动提示，delta 到达后清掉', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('tool', { name: 'k8s_check', phase: 'start' }));
    expect(reply(chat).activity).toBe('调用 k8s_check');

    await feed(frame('delta', { text: '好了' }));
    expect(reply(chat).activity).toBe('');

    harness.hold?.();
    await pending;
  });

  /*
   * 思考帧不再写活动提示 —— 内容已经在页面上滚了，再说一句「思考中…」是同一件事说两遍，
   * 还会占掉「正在调用 xxx」那行。真空白的兜底由页面按 turn 的空闲状态给（ChatPage 的 idleHint）。
   */
  it('thinking 帧不写活动提示', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('thinking', { text: '在想' }));

    expect(reply(chat).activity).toBe('');

    harness.hold?.();
    await pending;
  });
});

describe('useChat 工具确认', () => {
  it('确认帧暂停本轮，提交决定后用服务端 confirmationId 恢复且保留首次 runId', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('run', {
      sessionId: 'confirm-session', userId: 'console', runId: 'initial-run-id',
    }));
    await feed(frame('confirm', {
      confirmationId: 'cfm-123',
      replyId: 'reply-1',
      approvalMode: 'SELF',
      expiresAtMs: Date.now() + 60_000,
      tools: [{
        toolCallId: 'call-1',
        name: 'delete_pod',
        input: { environment: 'prod' },
        state: 'ASKING',
      }],
    }));
    await feed(frame('done', { status: 'WAITING' }));

    const turn = reply(chat);
    expect(turn.status).toBe('awaiting');
    expect(chat.pendingConfirmation.value?.confirmationId).toBe('cfm-123');
    expect(chat.pendingConfirmation.value?.approvalMode).toBe('SELF');
    harness.hold?.();
    await pending;

    const confirmed = chat.confirm([{ toolCallId: 'call-1', approved: true }]);
    await nextTick();
    expect(confirmHarness.confirmationId).toBe('cfm-123');
    expect(confirmHarness.decisions).toEqual([{ toolCallId: 'call-1', approved: true }]);

    confirmHarness.emit?.(frame('run', {
      sessionId: 'confirm-session', userId: 'console', runId: 'continuation-run-id',
    }));
    confirmHarness.emit?.(frame('delta', { text: '执行完成' }));
    confirmHarness.emit?.(frame('done', { status: 'DONE' }));
    confirmHarness.hold?.();
    await confirmed;

    expect(turn.runId).toBe('initial-run-id');
    expect(turn.continuationRunId).toBe('continuation-run-id');
    expect(turn.text).toBe('执行完成');
    expect(turn.status).toBe('done');
  });

  it('管理员在聊天页批准后立即回到正常对话，不再提示稍后刷新', async () => {
    const payload = btoa(JSON.stringify({ preferred_username: 'admin', role: 'ADMIN' }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    localStorage.setItem('md.token', `header.${payload}.signature`);
    sessionHarness.runs = [];
    try {
      const { chat, pending } = await startTurn(newAgent());
      await feed(frame('run', {
        sessionId: 'admin-session', userId: 'admin', runId: 'admin-run',
      }));
      await feed(frame('confirm', {
        confirmationId: 'cfm-admin',
        replyId: 'reply-admin',
        approvalMode: 'ADMIN',
        expiresAtMs: Date.now() + 60_000,
        tools: [{
          toolCallId: 'call-admin',
          name: 'delete_data',
          input: { table: 'orders' },
          state: 'ASKING',
        }],
      }));
      await feed(frame('done', { status: 'WAITING' }));

      await chat.approveAsAdministrator(
        [{ toolCallId: 'call-admin', approved: true }],
        '管理员确认',
      );

      const turn = reply(chat);
      expect(adminApprovalHarness.calls.at(-1)).toEqual({
        confirmationId: 'cfm-admin',
        decisions: [{ toolCallId: 'call-admin', approved: true, applyToolRule: false }],
        note: '管理员确认',
      });
      expect(chat.pendingConfirmation.value).toBeNull();
      expect(turn.status).toBe('streaming');
      expect(turn.externalApproval).toBe(true);
      expect(turn.activity).toContain('恢复执行');
      expect(turn.notice ?? '').toBe('');
      expect(chat.sending.value).toBe(true);
      harness.hold?.();
      await pending;
    } finally {
      localStorage.removeItem('md.token');
    }
  });

  it('审批中心批准后，原对话通过事件立即恢复对话态并在新 run 完成后接回完整会话', async () => {
    const agent = newAgent();
    sessionHarness.runs = [{ runId: 'initial-external-run', status: 'success' }];
    const { chat, pending } = await startTurn(agent);
    await feed(frame('run', {
      sessionId: 'external-session', userId: 'console', runId: 'initial-external-run',
    }));
    await feed(frame('confirm', {
      confirmationId: 'cfm-external',
      replyId: 'reply-external',
      approvalMode: 'ADMIN',
      expiresAtMs: Date.now() + 60_000,
      tools: [{
        toolCallId: 'call-external',
        name: 'dangerous_action',
        input: {},
        state: 'ASKING',
      }],
    }));
    await feed(frame('done', { status: 'WAITING' }));
    harness.hold?.();
    await pending;

    const applied = chat.applyExternalApproval({
      confirmationId: 'cfm-external',
      agentId: agent,
      userId: 'console',
      sessionId: 'external-session',
      runId: '',
      status: 'SCHEDULED',
      output: '',
    });
    expect(applied).toBe(true);
    expect(chat.pendingConfirmation.value).toBeNull();
    expect(reply(chat).status).toBe('streaming');
    expect(reply(chat).activity).toContain('恢复执行');

    await chat.refreshPendingConfirmation();
    sessionHarness.runs = [
      { runId: 'continuation-external-run', status: 'success' },
      { runId: 'initial-external-run', status: 'success' },
    ];
    historyHarness.load = async () => [
      histTurn('h-0', 'user', '你好'),
      histTurn('h-1', 'assistant', '后台恢复完成'),
    ];
    expect(await chat.refreshPendingConfirmation()).toBe('resolved');
    const finalTurn = reply(chat);
    expect(finalTurn.text).toBe('后台恢复完成');
    expect(finalTurn.continuationRunId).toBe('continuation-external-run');
    expect(finalTurn.status).toBe('done');
    expect(chat.sending.value).toBe(false);
  });
});

describe('useChat 错误文案', () => {
  /*
   * 文案必须来自后端。
   *
   * 为什么值得钉：页面把后端 error 字段当唯一真相（见 apiClient 的 readApiFailure），
   * 前端一旦按状态码另写一套"404 = agent 不存在"，后端改文案前端不跟，
   * 而且猜错时会把排查方向带偏 —— 真发生过一次：新建 agent 没热装配，
   * 页面显示"agent 不存在或未装配"，看着像请求发错了地方。
   */
  it('404 时直接显示后端给的那句话，不按状态码另写一套', async () => {
    const agent = newAgent();
    const { chat, pending } = await startTurn(agent);
    const backend = `agent 不存在或未装配: ${agent}（到 Agent 列表确认它已发布，或点一次「重载」）`;

    harness.fail?.(new ApiError(backend, 404, { error: backend }));
    await pending;

    const turn = reply(chat);
    expect(turn.status).toBe('error');
    expect(turn.error).toBe(backend);
  });

  it('后端没给文案（网络层失败）时落回 Error 自带的那句', async () => {
    const { chat, pending } = await startTurn(newAgent());

    harness.fail?.(new TypeError('Failed to fetch'));
    await pending;

    expect(reply(chat).error).toBe('Failed to fetch');
  });

  it('403 被 SSE data 包装时提取权限资源，而不是把协议文本挂到错误上', async () => {
    const { chat, pending } = await startTurn(newAgent());
    const raw = 'data:{"error":"没有资源访问权限: AGENT/nine_data_agent",'
      + '"code":"RESOURCE_ACCESS_DENIED",'
      + '"detail":{"resourceKey":"nine_data_agent","resourceType":"AGENT"}}';

    harness.fail?.(new ApiError(raw, 403, null));
    await pending;

    const turn = reply(chat);
    expect(turn.status).toBe('error');
    expect(turn.error).toBe('没有资源访问权限: AGENT/nine_data_agent');
    expect(turn.failure).toEqual({
      kind: 'permission_denied',
      message: '没有资源访问权限: AGENT/nine_data_agent',
      code: 'RESOURCE_ACCESS_DENIED',
      resourceType: 'AGENT',
      resourceKey: 'nine_data_agent',
    });
  });
});

describe('useChat 停止', () => {
  it('done 到达后立即释放输入状态，不等待传输层关闭', async () => {
    const { chat, pending } = await startTurn(newAgent());
    await feed(frame('run', {
      sessionId: 'done-session', userId: 'console', runId: 'done-run-1',
    }));
    await feed(frame('done', { status: 'DONE' }));

    expect(reply(chat).status).toBe('done');
    // 假流刻意没有 resolve，模拟服务端晚关连接；输入状态仍必须马上恢复。
    expect(chat.sending.value).toBe(false);
    harness.hold?.();
    await pending;
    expect(chat.sending.value).toBe(false);
  });

  it('停止立即断开 SSE、保留半截内容并提示已停止', async () => {
    cancelHarness.calls.length = 0;
    cancelHarness.status = 'CANCEL_REQUESTED';
    const agent = newAgent();
    const { chat, pending } = await startTurn(agent);
    await feed(frame('run', {
      sessionId: 'stop-session', userId: 'console', runId: 'stop-run-1',
    }));
    await feed(frame('delta', { text: '半截回答' }));

    const stopTask = chat.stop();

    // 不等服务端 cancel 响应，也不等旧 SSE 再吐 done：页面同步进入已停止状态。
    expect(reply(chat).status).toBe('cancelled');
    expect(reply(chat).text).toBe('半截回答');
    expect(reply(chat).activity).toBe('');
    expect(chat.sending.value).toBe(false);

    await stopTask;
    await pending;

    expect(cancelHarness.calls).toEqual([[agent, 'stop-run-1', 'console']]);
    harness.hold?.();
    await pending;

    const turn = reply(chat);
    expect(turn.text).toBe('半截回答');
    expect(turn.status).toBe('cancelled');
    expect(turn.error).toBe('');
    expect(chat.sending.value).toBe(false);

    // 停止后浏览器缓冲里即使还有迟到的旧帧，也不能继续往正文追加内容。
    await feed(frame('delta', { text: '不该出现' }));
    expect(reply(chat).text).toBe('半截回答');
  });
});

/** 造一条回放用的历史消息（字段值按 features/chat/history.ts 的约定给全）。 */
function histTurn(id: string, role: 'user' | 'assistant', text: string): ChatTurn {
  return {
    id, role, text, thinking: '', thinkingOpen: false, thinkingTouched: true,
    activity: '', runId: '', status: 'done', error: '',
  };
}

describe('useChat 恢复后台运行', () => {
  it('按会话存储中的 runId 重新订阅，不重复发起模型请求', async () => {
    const agent = newAgent();
    const key = `md-agent-active-run:${agent}`;
    executionHarness.status = 'RUNNING';
    executionHarness.terminal = false;
    runHarness.calls.length = 0;
    historyHarness.load = async () => [];
    window.sessionStorage.setItem(key, JSON.stringify({
      runId: 'run-bg',
      sessionId: 's-bg',
      userId: 'admin',
      userText: '后台继续',
    }));
    try {
      const chat = useChat(() => agent);
      const restoring = chat.restoreActiveRun();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(runHarness.calls).toEqual([[agent, 'run-bg']]);
      expect(chat.sessionId.value).toBe('s-bg');
      expect(chat.turns.value[0]).toMatchObject({ role: 'user', text: '后台继续' });

      runHarness.emit?.(frame('run', {
        sessionId: 's-bg', userId: 'admin', runId: 'run-bg', turnId: 'turn-bg',
      }));
      runHarness.emit?.(frame('delta', { text: '恢复输出' }));
      await new Promise((resolve) => setTimeout(resolve, 60));
      runHarness.emit?.(frame('final', { text: '恢复完成' }));
      runHarness.emit?.(frame('done', { status: 'DONE' }));
      runHarness.hold?.();
      await restoring;

      expect(chat.turns.value.map((turn) => turn.text)).toEqual(['后台继续', '恢复完成']);
      expect(chat.sending.value).toBe(false);
      expect(window.sessionStorage.getItem(key)).toBeNull();
    } finally {
      window.sessionStorage.removeItem(key);
      executionHarness.status = 'DONE';
      executionHarness.terminal = true;
    }
  });

  it('刷新恢复时保留创建该轮时的 Harness 模式，不依赖 Agent 列表加载时序', async () => {
    const agent = newAgent();
    const key = `md-agent-active-run:${agent}`;
    executionHarness.status = 'RUNNING';
    executionHarness.terminal = false;
    runHarness.calls.length = 0;
    historyHarness.load = async () => [];
    window.sessionStorage.setItem(key, JSON.stringify({
      runId: 'run-bg-harness',
      sessionId: 's-bg-harness',
      userId: 'admin',
      userText: '继续查任务',
      harness: true,
    }));
    try {
      // 模拟刷新瞬间 agents/options 还没返回：这时模式判定为 false。
      const chat = useChat(() => agent, { harness: () => false });
      const restoring = chat.restoreActiveRun();
      await new Promise((resolve) => setTimeout(resolve, 20));

      runHarness.emit?.(frame('run', {
        sessionId: 's-bg-harness', userId: 'admin',
        runId: 'run-bg-harness', turnId: 'turn-bg-harness',
      }));
      runHarness.emit?.(frame('tool', {
        name: 'read_file', callId: 'read-h', phase: 'start', kind: 'tool',
      }));
      runHarness.emit?.(frame('tool_action', {
        callId: 'read-h', name: 'read_file', summary: '读取文件：AGENTS.md',
      }));
      await nextTick();

      const assistant = reply(chat);
      expect(assistant.harness).toBe(true);
      expect(assistant.executionSteps?.[0].details[0].summary).toBe('读取文件：AGENTS.md');
      expect(assistant.executionOpen).toBe(false);

      runHarness.emit?.(frame('done', { status: 'DONE' }));
      runHarness.hold?.();
      await restoring;
    } finally {
      window.sessionStorage.removeItem(key);
      executionHarness.status = 'DONE';
      executionHarness.terminal = true;
    }
  });

  it('指定会话刷新时只接管属于该会话的活动 run', async () => {
    const agent = newAgent();
    const key = `md-agent-active-run:${agent}`;
    runHarness.calls.length = 0;
    window.sessionStorage.setItem(key, JSON.stringify({
      runId: 'run-s1', sessionId: 's1', userId: 'admin',
      userText: '问题', harness: false,
    }));
    try {
      const chat = useChat(() => agent);
      await chat.restoreActiveRun({ userId: 'admin', sessionId: 's2' });
      expect(runHarness.calls).toEqual([]);
    } finally {
      window.sessionStorage.removeItem(key);
    }
  });

  it('恢复期间 run 刚好结束并已归档时，不重复补提问或重放旧回答', async () => {
    const agent = newAgent();
    const key = `md-agent-active-run:${agent}`;
    executionHarness.status = 'RUNNING';
    executionHarness.terminal = false;
    runHarness.calls.length = 0;
    const archivedUser = histTurn('h-u', 'user', '恢复测试');
    archivedUser.turnId = 'turn-race';
    const archivedAssistant = histTurn('h-a', 'assistant', '已经完成的回答');
    archivedAssistant.turnId = 'turn-race';
    historyHarness.load = async () => [archivedUser, archivedAssistant];
    window.sessionStorage.setItem(key, JSON.stringify({
      runId: 'run-race', sessionId: 's-race', userId: 'admin',
      userText: '恢复测试', turnId: 'turn-race', harness: true,
    }));
    try {
      const chat = useChat(() => agent, { harness: () => true });
      await chat.restoreActiveRun();

      expect(runHarness.calls).toEqual([]);
      expect(chat.turns.value.map((turn) => turn.text))
        .toEqual(['恢复测试', '已经完成的回答']);
      expect(window.sessionStorage.getItem(key)).toBeNull();
    } finally {
      window.sessionStorage.removeItem(key);
      executionHarness.status = 'DONE';
      executionHarness.terminal = true;
    }
  });
});

describe('useChat 打开历史会话', () => {
  beforeEach(() => {
    historyHarness.calls.length = 0;
    historyHarness.load = null;
    historyHarness.page = null;
  });

  it('会话键与生效用户换成这条会话的，并把历史铺上来', async () => {
    const agent = newAgent();
    historyHarness.load = async () => [
      histTurn('h-0', 'user', '帮我查工时'),
      histTurn('h-1', 'assistant', '好的'),
    ];
    const chat = useChat(() => agent);

    await chat.openSession('wo7U1', 'single-abc');

    // 请求里的两个标识就是 run 表里的两列原值 —— 原样带回去才会落到同一个记忆分区
    expect(historyHarness.calls).toEqual([[agent, 'wo7U1', 'single-abc']]);
    expect(chat.sessionId.value).toBe('single-abc');
    expect(chat.userId.value).toBe('wo7U1');
    expect(chat.turns.value.map((t) => t.text)).toEqual(['帮我查工时', '好的']);
    expect(chat.loadingHistory.value).toBe(false);
  });

  it('重新打开已完成会话时恢复用时和步骤过程', async () => {
    const agent = newAgent();
    const sessionId = 'exec-history';
    const storageKey = `md-agent-execution-steps:${agent}:admin:${sessionId}`;
    try {
      const { chat, pending } = await startHarnessTurn(agent);
      harness.emit?.(frame('run', {
        sessionId, userId: 'admin', runId: 'run-exec-history',
        turnId: 'turn-exec-history', startedAtMs: Date.now() - 166000,
      }));
      harness.emit?.(frame('delta', { text: '检查环境配置' }));
      harness.emit?.(frame('tool', {
        name: 'read_file', callId: 'r-1', phase: 'start', kind: 'tool',
      }));
      harness.emit?.(frame('tool_action', {
        callId: 'r-1', summary: '读取文件：AGENTS.md',
      }));
      harness.emit?.(frame('tool', {
        name: 'read_file', callId: 'r-1', phase: 'end', state: 'SUCCESS',
      }));
      harness.emit?.(frame('final', { text: '最终回答' }));
      harness.emit?.(frame('done', { status: 'DONE', elapsedMs: 166000 }));
      await new Promise((resolve) => setTimeout(resolve, 60));
      harness.hold?.();
      await pending;

      historyHarness.load = async () => {
        const archived = histTurn('h-1', 'assistant', '最终回答');
        archived.turnId = 'turn-exec-history';
        return [histTurn('h-0', 'user', '检查环境'), archived];
      };
      await chat.openSession('admin', sessionId);

      const restored = chat.turns.value.find((turn) => turn.role === 'assistant');
      expect(restored?.executionSteps?.[0].title).toBe('检查环境配置');
      expect(restored?.executionSteps?.[0].details[0].summary).toBe('读取文件：AGENTS.md');
      expect(restored?.executionElapsedMs).toBe(166000);
      expect(restored?.executionOpen).toBe(false);
    } finally {
      window.sessionStorage.removeItem(storageKey);
    }
  });

  it('读历史失败时保留会话键，只把原因挂到页面级 error 上', async () => {
    const agent = newAgent();
    historyHarness.load = async () => {
      throw new Error('状态表不存在');
    };
    const chat = useChat(() => agent);

    await chat.openSession('wo7U1', 'single-abc');

    /*
     * 会话键必须留着：读取失败只说明"上下文看不到"，不说明"不能接着聊"。
     * 回滚会话键会把"接着聊"一起弄丢，那才是用户真正要做的事。
     */
    expect(chat.sessionId.value).toBe('single-abc');
    expect(chat.error.value).toBe('状态表不存在');
    expect(chat.loadingHistory.value).toBe(false);
  });

  it('连点两条会话时以最后点的那条为准，先发的那次结果作废', async () => {
    const agent = newAgent();
    const resolvers: Array<(turns: ChatTurn[]) => void> = [];
    historyHarness.load = () =>
      new Promise<ChatTurn[]>((resolve) => {
        resolvers.push(resolve);
      });
    const chat = useChat(() => agent);

    const first = chat.openSession('u1', 's1');
    // 加载中的状态要让页面能看出来（它挡发送按钮，也决定消息区显示"正在读取"）
    expect(chat.loadingHistory.value).toBe(true);

    const second = chat.openSession('u2', 's2');

    // 后点的先回来
    resolvers[1]([histTurn('h-0', 'assistant', '第二条')]);
    await second;
    // 先点的后回来 —— 它不该覆盖上面那条
    resolvers[0]([histTurn('h-0', 'assistant', '第一条')]);
    await first;

    expect(chat.sessionId.value).toBe('s2');
    expect(chat.turns.value.map((t) => t.text)).toEqual(['第二条']);
    expect(chat.loadingHistory.value).toBe(false);
  });

  it('会话键缺一段就不发请求（run 表里 user_id 为 NULL 的会话就是这种）', async () => {
    const agent = newAgent();
    historyHarness.load = async () => [];
    const chat = useChat(() => agent);

    await chat.openSession('', 'single-abc');

    expect(historyHarness.calls).toEqual([]);
    expect(chat.sessionId.value).toBe('');
  });

  it('按游标加载更早消息，并保持新旧顺序', async () => {
    const agent = newAgent();
    const requests: Array<Record<string, unknown>> = [];
    historyHarness.page = async (_agentId, _userId, _sessionId, options) => {
      requests.push(options);
      if (!options.beforeMessageId) {
        return {
          turns: [histTurn('h-20', 'user', '最近一条')],
          hasMore: true,
          oldestMessageId: 'm20',
          messageCount: 20,
        };
      }
      return {
        turns: [histTurn('h-0', 'user', '更早一条')],
        hasMore: false,
        oldestMessageId: 'm1',
        messageCount: 20,
      };
    };
    const chat = useChat(() => agent);

    await chat.openSession('u1', 's1');
    expect(chat.hasMoreHistory.value).toBe(true);
    await chat.loadEarlier();

    expect(requests[1]).toMatchObject({
      limit: 20,
      offset: 20,
      beforeMessageId: 'm20',
      idOffset: 20,
    });
    expect(chat.turns.value.map((turn) => turn.text)).toEqual(['更早一条', '最近一条']);
    expect(chat.hasMoreHistory.value).toBe(false);
    expect(chat.loadingEarlier.value).toBe(false);
  });
});
