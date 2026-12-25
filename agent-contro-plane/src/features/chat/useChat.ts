/*
 * 对话状态机 —— 按 agent 分区。
 *
 * 为什么状态挂在模块级，而不是「每次 useChat() 一份」：
 * 切换 agent 就是切换会话。状态如果跟着组件走，从 A 切到 B 再切回 A，
 * A 的对话就没了 —— 用户会认为「我刚说的话丢了」。
 * 所以这里按 agentId 各存一份，切回来就是原样。
 *
 * 存的是「内存里的当前会话」：刷新页面即丢（落库是后续的事，见
 * docs/develop/2026-09-21_chat-page-and-sse.md 的缺口表）。
 */
import { computed, reactive, watch } from 'vue';
import {
  cancelChatRun,
  fetchRunExecution,
  parseChatArtifact,
  streamChat,
  streamConfirm,
  streamRun,
} from './api';
import { fetchSessionDetail } from '@/api/sessions';
import type { ToolApprovalResolvedEvent } from './approvalSync';
import { chatFailureFromCause, chatFailureFromFrame } from './failure';
import { CHAT_HISTORY_PAGE_SIZE, loadConversationPage } from './history';
import { CONSOLE_USER_ID } from './model';
import { platformGovernanceApi } from '@/api/platformGovernance';
import { isToolApprover, readCurrentUsername } from '@/lib/auth';
import { ApiError } from '@/lib/apiClient';
import { userFacingErrorMessage } from '@/lib/userFacingError';
import type {
  ChatConfirmation,
  ChatAttachment,
  ChatFrame,
  ChatTurn,
  ExecutionDetail,
  ExecutionStep,
  ToolConfirmationDecision,
} from './model';

/** 一个 agent 的会话。 */
interface Conversation {
  /** 所属 agent；后台 run 恢复时用它定位 sessionStorage 与接口路径。 */
  agentId: string;
  /** 后端回执的会话键；空串 = 这个 agent 还没发过第一条。 */
  sessionId: string;
  /**
   * 后端回执的实际用户标识；空串 = 这个 agent 还没发过第一条。
   *
   * 存的是「后端说用了谁」而不是「前端想用谁」：请求里没带时后端会填默认值，
   * 页头显示的必须是那个生效值 —— 拿请求值去显示，等于把后端的回执当摆设。
   */
  userId: string;
  turns: ChatTurn[];
  /**
   * 这个 agent 是不是正在答。
   *
   * 按 agent 分开而不是全局一个开关：A 还在跑的时候切到 B，B 应该能照常问 ——
   * 两条流各写各的会话，不会串（每条流里的回调捕获的是自己那条消息对象）。
   */
  sending: boolean;
  /**
   * 正在取这条历史会话的内容。
   *
   * <p>与 sending 分开：两者都会把"发送"按钮挡住，但页面上要说的话完全不同 ——
   * 一个是"它在回答"，一个是"正在把历史读出来"。合成一个布尔，
   * 页面就只能对着一件正在加载的事说"正在回答"。
   */
  loadingHistory: boolean;
  loadingEarlier: boolean;
  /** 正在执行刷新恢复流程，避免 onMounted 与路由会话恢复并发起两次 attach。 */
  restoring: boolean;
  hasMoreHistory: boolean;
  historyOffset: number;
  oldestHistoryMessageId: string;
  /** 页面级错误：请求根本没发出去、agent 不存在…… 这类错不属于某一条消息。 */
  error: string;
}

/** agentId 还没确定时（列表正在加载）的兜底对象，只读不可写。 */
const EMPTY: Conversation = {
  agentId: '',
  sessionId: '',
  userId: '',
  turns: [],
  sending: false,
  loadingHistory: false,
  loadingEarlier: false,
  restoring: false,
  hasMoreHistory: false,
  historyOffset: 0,
  oldestHistoryMessageId: '',
  error: '',
};

/*
 * 会话仓库。用 reactive 而不是普通 Map：
 * 普通 Map 里存的对象不会被转成响应式代理，页面读到它变了也不会重新渲染。
 */
const store = reactive<Record<string, Conversation>>({});

function ensure(agentId: string): void {
  if (agentId && !store[agentId]) {
    store[agentId] = {
      agentId,
      sessionId: '',
      userId: '',
      turns: [],
      sending: false,
      loadingHistory: false,
      loadingEarlier: false,
      restoring: false,
      hasMoreHistory: false,
      historyOffset: 0,
      oldestHistoryMessageId: '',
      error: '',
    };
  }
}

/*
 * 进行中的请求句柄，按 agent 存。
 * 这样才能做到「停掉这一个 agent 的回答」，而不是把页面上所有流一起掐掉 ——
 * 全局只留一个句柄的话，第二个请求会把第一个的句柄覆盖掉，先发的那条就再也停不下来了。
 */
const controllers = new Map<string, AbortController>();

const ACTIVE_RUN_PREFIX = 'md-agent-active-run:';

interface PersistedActiveRun {
  runId: string;
  sessionId: string;
  userId: string;
  userText: string;
  turnId: string;
  /** 创建这一轮时固化的 Agent 模式，避免刷新后 Agent 列表还没回来时错判。 */
  harness: boolean;
}

function activeRunKey(agentId: string): string {
  return `${ACTIVE_RUN_PREFIX}${agentId}`;
}

function readPersistedRun(agentId: string): PersistedActiveRun | null {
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

/** 当前 agent 是否还有未收口的后台 run；有则交给 restoreActiveRun 接管，避免被“最近会话”覆盖。 */
export function hasPersistedActiveRun(agentId: string): boolean {
  return Boolean(agentId) && readPersistedRun(agentId) !== null;
}

function writePersistedRun(agentId: string, state: PersistedActiveRun): void {
  try {
    window.sessionStorage.setItem(activeRunKey(agentId), JSON.stringify(state));
  } catch {
    // sessionStorage 不可用时不影响当前页面内的对话。
  }
}

function clearPersistedRun(agentId: string, runId?: string): void {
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

const EXECUTION_CACHE_PREFIX = 'md-agent-execution-steps:';
const EXECUTION_CACHE_MAX_TURNS = 80;

interface StoredExecution {
  steps: ExecutionStep[];
  elapsedMs?: number;
}

function executionCacheKey(agentId: string, userId: string, sessionId: string): string {
  return `${EXECUTION_CACHE_PREFIX}${encodeURIComponent(agentId)}:`
    + `${encodeURIComponent(userId)}:${encodeURIComponent(sessionId)}`;
}

function readExecutionCache(agentId: string, userId: string, sessionId: string): Record<string, StoredExecution> {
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

function persistExecutionState(target: Conversation, turn: ChatTurn): void {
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

function cloneExecutionStateSteps(steps: ExecutionStep[]): ExecutionStep[] {
  return steps.map((step) => ({
    ...step,
    details: step.details.map((detail) => ({ ...detail })),
  }));
}

function restoreExecutionStates(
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

function runIdOf(turn: ChatTurn): string {
  return turn.continuationRunId || turn.runId;
}

function rememberActiveRun(target: Conversation, turn: ChatTurn): void {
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

/*
 * 每个 agent 的"取历史"序号，见 openSession。
 * 它防的是同一栏里连点两条会话时，先发的那次请求后回来、把后点那条的内容覆盖掉。
 */
const openSeq = new Map<string, number>();

/** 自增序号只用于生成消息 key，与后端无关，所以模块级一个计数器就够。 */
let counter = 0;
let executionStepCounter = 0;

export interface UseChatOptions {
  /** 当前 agent 是否为 HARNESS；只在实时流中启用公开行动轨迹。 */
  harness?: () => boolean;
}

/** 每个待确认工单出现时，会话里已经存在的 runId 快照；用于识别审批后新增的恢复 run。 */
const approvalBaselines = new Map<string, Set<string>>();
/**
 * @param agentId 当前 agent 的取值函数（传 ref 或 computed 都行）。
 *                收成函数而不是 Ref<string>：computed 的 value 是只读的，
 *                写成 Ref 参数在某些 Vue 版本的声明下会因为 readonly 而报类型错。
 */
export function useChat(agentId: () => string, options: UseChatOptions = {}) {
  /*
   * 先确保对象存在，再让下面的 computed 去读。
   * 顺序很重要：如果让 computed 顺手创建（读的时候写响应式状态），
   * 就会在同一次求值里写回它自己依赖的那个键 —— Vue 里这是要避免的写法。
   * immediate 让它在 setup 期间就跑，渲染时读到的绝不会是 EMPTY。
   */
  watch(agentId, ensure, { immediate: true });

  /** 当前 agent 的会话。agentId 一变，这个 computed 就指向另一个对象。 */
  const conversation = computed(() => store[agentId()] ?? EMPTY);
  const turns = computed(() => conversation.value.turns);
  const sessionId = computed(() => conversation.value.sessionId);
  const userId = computed(() => conversation.value.userId);
  const sending = computed(() => conversation.value.sending);
  const loadingHistory = computed(() => conversation.value.loadingHistory);
  const loadingEarlier = computed(() => conversation.value.loadingEarlier);
  const hasMoreHistory = computed(() => conversation.value.hasMoreHistory);
  const error = computed(() => conversation.value.error);
  /** 最后一条消息 —— 页面靠它决定要不要跟着滚动到底。 */
  const lastTurn = computed<ChatTurn | undefined>(() => turns.value[turns.value.length - 1]);
  const pendingConfirmation = computed<ChatConfirmation | null>(() => {
    for (let i = turns.value.length - 1; i >= 0; i -= 1) {
      const turn = turns.value[i];
      if (turn.status === 'awaiting' && turn.confirmation) return turn.confirmation;
    }
    return null;
  });
  const harness = (): boolean => Boolean(options.harness?.());
  /** 已经由后台审批接管、正在轮询恢复 run 的轮次。 */
  const externalApprovalPending = computed(() =>
    turns.value.some((turn) => Boolean(turn.externalApproval)),
  );

  /**
   * 把一帧落到指定会话的指定消息上。
   *
   * <p>会话对象是**参数**而不是从当前 agentId 现取：run 帧会回写会话键，
   * 如果那时候用户已经切到了别的 agent，现取就会把 A 的会话键写到 B 身上
   * （之后 B 的对话会续进 A 的会话记忆里）。这类错只有"发送后立刻切换"才复现，
   * 所以宁可在签名上多传一个参数，也不留下这种依赖当前 UI 状态的隐式前提。
   *
   * <p>字段缺失一律按「没有」处理，不抛错也不渲染 undefined。
   */
  function applyFrame(
    target: Conversation,
    turn: ChatTurn,
    frame: ChatFrame,
    preserveRunId = false,
  ): void {
    // 用户点击停止后即使浏览器还缓冲着几帧旧 SSE，也不能再往已停止的正文里追加字符。
    if (turn.status === 'cancelled') return;
    const harnessMode = turn.harness ?? harness();
    switch (frame.type) {
      case 'run': {
        const incoming = text(frame.data.sessionId);
        if (incoming) target.sessionId = incoming;
        // userId 一并记下：它和 sessionId 一起决定这次对话用哪一份记忆（后端按两者合成状态键）
        const effectiveUser = text(frame.data.userId);
        if (effectiveUser) target.userId = effectiveUser;
        // runId 记在「这一条回答」上而不是会话上：一次提问 = 一条 run，
        // 会话里有多少轮就有多少个 run。挂到会话上会让历史答案都指向最后一次执行。
        const runId = text(frame.data.runId);
        if (runId && (!preserveRunId || !turn.runId)) {
          turn.runId = runId;
        } else if (runId && runId !== turn.runId) {
          // 确认恢复是新的 run：首次 runId 保留用于追溯请求，链路入口改挂继续执行的那条。
          turn.continuationRunId = runId;
        }
        const turnId = text(frame.data.turnId);
        if (turnId && !turn.turnId) turn.turnId = turnId;
        if (harnessMode && turn.executionStartedAtMs === undefined) {
          turn.executionStartedAtMs = typeof frame.data.startedAtMs === 'number'
            ? frame.data.startedAtMs : Date.now();
        }
        rememberActiveRun(target, turn);
        break;
      }
      case 'delta':
        turn.text += text(frame.data.text);
        turn.finalized = false;
        // 正文一到就把动作提示收掉：两个同时显示会让人以为还在跑
        turn.activity = '';
        // 正文开始了就把思考区收起来（用户手动展开过则不动，见 autoCollapseThinking）
        autoCollapseThinking(turn);
        break;
      case 'thinking':
        turn.thinking += text(frame.data.text);
        /*
         * 这里不再写 turn.activity = '思考中…'。
         *
         * 思考内容自己已经在页面上滚动了，再挂一句「思考中…」是同一件事说两遍；
         * 而且它会占着活动提示那一行，把「正在调用 xxx」这类真信息的位置占掉。
         * 「什么帧都还没来」的那种空白，改由页面按 turn 的空闲状态兜（见 ChatPage 的 idleHint）。
         */
        break;
      case 'tool': {
        const name = text(frame.data.name);
        if (!name) break;
        const kind = text(frame.data.kind);
        const callId = text(frame.data.callId) || name;
        if (harnessMode) {
          if (frame.data.phase === 'start') {
            beginHarnessToolDetail(turn, callId, name, kind);
          } else {
            finishHarnessToolDetail(turn, callId, text(frame.data.state));
          }
          persistExecutionState(target, turn);
          break;
        }
        const failed = isFailedState(text(frame.data.state));
        if (kind === 'subagent') {
          if (frame.data.phase === 'start') {
            demoteDraftToProcess(turn);
            turn.activity = subagentActivity(name);
          } else {
            recordProcessNote(
              turn,
              failed
                ? `${subagentActivity(name)}失败`
                : name === 'wait_async_results'
                  ? '子 Agent 已返回结果'
                  : '子 Agent 任务已完成',
            );
            turn.activity = '';
          }
          break;
        }
        if (frame.data.phase === 'start') {
          demoteDraftToProcess(turn);
          turn.activity = toolActivity(name);
        } else {
          if (failed) recordProcessNote(turn, `${toolActivity(name)}失败`);
          turn.activity = '';
        }
        break;
      }
      case 'tool_action': {
        const summary = harnessText(text(frame.data.summary));
        if (!summary) break;
        if (harnessMode) {
          applyHarnessToolAction(
            turn,
            text(frame.data.callId),
            text(frame.data.name),
            summary,
            text(frame.data.phase),
            text(frame.data.state),
            text(frame.data.kind),
          );
          persistExecutionState(target, turn);
          break;
        }
        recordProcessNote(turn, summary);
        turn.activity = summary;
        break;
      }
      case 'subagent_progress': {
        const child = text(frame.data.agentId);
        if (!child) break;
        const tool = text(frame.data.tool);
        const summary = harnessText(text(frame.data.summary));
        const state = (text(frame.data.state) || 'running').toUpperCase();
        if (harnessMode) {
          updateHarnessSubagentDetail(turn, child, tool, summary, state);
          persistExecutionState(target, turn);
          break;
        }
        if (isFailedState(state)) {
          recordProcessNote(turn, `子 Agent ${child}：${summary || tool || '工具调用'}失败`);
          turn.activity = `子 Agent ${child} 返回失败`;
        } else if (state === 'RUNNING') {
          turn.activity = summary
            ? `子 Agent ${child} · ${summary}`
            : tool ? `子 Agent ${child} · 正在调用 ${tool}` : `子 Agent ${child} · 思考中`;
        } else {
          turn.activity = `子 Agent ${child} 正在整理结果…`;
        }
        break;
      }
      case 'confirm': {
        if (harnessMode) {
          setCurrentExecutionActivity(turn, '等待确认工具调用');
          turn.activity = '等待确认工具调用';
          const confirmation = parseConfirmation(frame.data);
          if (!confirmation) {
            turn.status = 'error';
            turn.error = '后端返回了无效的工具确认请求';
            break;
          }
          turn.confirmation = confirmation;
          turn.status = 'awaiting';
          void captureApprovalBaseline(target, turn, confirmation);
          autoCollapseThinking(turn);
          break;
        }
        demoteDraftToProcess(turn);
        recordProcessNote(turn, '等待确认工具调用');
        const confirmation = parseConfirmation(frame.data);
        if (!confirmation) {
          turn.status = 'error';
          turn.error = '后端返回了无效的工具确认请求';
          break;
        }
        turn.confirmation = confirmation;
        turn.status = 'awaiting';
        turn.activity = '等待确认工具调用';
        void captureApprovalBaseline(target, turn, confirmation);
        autoCollapseThinking(turn);
        break;
      }
      case 'artifact': {
        const artifact = parseChatArtifact(frame.data);
        if (!artifact || artifact.status !== 'READY') break;
        if (artifact.turnId && !turn.turnId) turn.turnId = artifact.turnId;
        const current = turn.artifacts ?? [];
        if (!current.some((item) => item.artifactId === artifact.artifactId)) {
          turn.artifacts = [...current, artifact];
        }
        break;
      }
      case 'final': {
        const finalText = text(frame.data.text);
        if (harnessMode) {
          if (finalText) {
            const provisional = turn.text.trim();
            if (provisional && provisional !== finalText.trim()) {
              startExecutionStepFromText(turn, provisional, '整理阶段结果');
            }
            turn.text = finalText;
            turn.finalized = true;
          }
          closeExecutionSteps(turn, 'success');
          turn.activity = '';
          turn.executionOpen = false;
          turn.thinkingTouched = true;
          turn.thinkingOpen = false;
          persistExecutionState(target, turn);
          break;
        }
        if (finalText) {
          const provisional = turn.text.trim();
          if (provisional && provisional !== finalText.trim()) {
            recordProcessNote(turn, provisional);
          }
          turn.text = finalText;
          turn.finalized = true;
        }
        turn.activity = '';
        // Codex 式收口：final 一出现，思考与全部过程统一收起，正文区只保留最终答案。
        turn.thinkingTouched = true;
        turn.thinkingOpen = false;
        turn.processOpen = false;
        break;
      }
      case 'done':
        /*
         * 协议终态一到就立即释放输入框，不把“传输连接何时关闭”作为可输入的前置条件。
         * streamSse 也会在 done 后主动 cancel reader；这里是 UI 层的第二道保险。
         */
        target.sending = false;
        if (harnessMode && typeof frame.data.elapsedMs === 'number') {
          turn.executionElapsedMs = frame.data.elapsedMs;
        }
        if (frame.data.status === 'WAITING') {
          turn.status = 'awaiting';
          turn.activity = '等待确认工具调用';
        } else if (frame.data.status === 'CANCELLED') {
          if (harnessMode) closeExecutionSteps(turn, 'cancelled');
          turn.status = 'cancelled';
          turn.activity = '';
          turn.error = '';
          turn.failure = undefined;
          turn.confirmation = null;
          // 用户主动停止时保留已经收到的最后一段，并把旧后端未发 final 的部分视为最终交付。
          if (turn.text) turn.finalized = true;
          turn.thinkingTouched = true;
          turn.thinkingOpen = false;
          turn.processOpen = false;
        } else {
          turn.status = frame.data.status === 'ERROR' ? 'error' : 'done';
          if (harnessMode) {
            closeExecutionSteps(turn, frame.data.status === 'ERROR' ? 'error' : 'success');
            turn.executionOpen = frame.data.status === 'ERROR';
          }
          turn.activity = '';
          if (frame.data.status !== 'ERROR') turn.failure = undefined;
          turn.confirmation = null;
          turn.externalApproval = false;
          if (frame.data.status !== 'ERROR' && turn.text) turn.finalized = true;
          if (frame.data.status !== 'ERROR') {
            turn.thinkingTouched = true;
            turn.thinkingOpen = false;
            turn.processOpen = false;
          }
        }
        autoCollapseThinking(turn);
        if (harnessMode) persistExecutionState(target, turn);
        clearPersistedRun(target.agentId, runIdOf(turn));
        break;
      case 'error':
        target.sending = false;
        if (harnessMode) {
          closeExecutionSteps(turn, 'error');
          turn.executionOpen = true;
        }
        if (!harnessMode && !turn.finalized) demoteDraftToProcess(turn);
        turn.status = 'error';
        applyFailure(turn, chatFailureFromFrame(frame.data));
        turn.activity = '';
        turn.confirmation = null;
        turn.externalApproval = false;
        autoCollapseThinking(turn);
        if (harnessMode) persistExecutionState(target, turn);
        clearPersistedRun(target.agentId, runIdOf(turn));
        break;
    }
  }

  /**
   * 收起思考区 —— 但只在用户没亲手展开过的时候。
   *
   * 收起的触发点有三处（正文首字到达、done、error），全部收敛到这个函数，
   * 免得三处各写一遍 `if (!thinkingTouched)`，漏一处就会出现「出错时思考区还敞着」
   * 这种只在小概率路径上出现的状态。
   */
  function autoCollapseThinking(turn: ChatTurn): void {
    if (!turn.thinkingTouched) turn.thinkingOpen = false;
  }

  /**
   * 临时正文转成一行低亮度过程摘要。
   *
   * 把 Markdown 标记和多余空白压平；页面告知“做过什么”即可，原始模型文字仍完整
   * 留在执行链路里排障。不再截断步骤数，避免长任务的后半段被静默吞掉。
   */
  function demoteDraftToProcess(turn: ChatTurn): void {
    const summary = compactProcessText(turn.text);
    if (summary) recordProcessNote(turn, summary);
    turn.text = '';
    turn.finalized = false;
  }

  function recordProcessNote(turn: ChatTurn, raw: string): void {
    const note = compactProcessText(raw);
    if (!note) return;
    const current = turn.processNotes ?? [];
    if (current[current.length - 1] === note) return;
    turn.processNotes = [...current, note];
    if (turn.processOpen === undefined) turn.processOpen = false;
  }

  /** Harness 的公开进展文字：只做轻度压缩，不用过程区的 140 字上限。 */
  function harnessText(raw: string): string {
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

  function isFailedState(state: string): boolean {
    const normalized = state.trim().toUpperCase();
    return Boolean(normalized)
      && !['SUCCESS', 'SUCCEEDED', 'OK', 'DONE', 'COMPLETED', 'RUNNING'].includes(normalized);
  }

  function toolActivity(name: string): string {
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

  function subagentActivity(name: string): string {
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
    steps.push(step);
    turn.executionSteps = steps;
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

  function startExecutionStepFromText(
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

  const MAX_HARNESS_STEP_DETAILS = 12;

  /**
   * 一个阶段只在出现新的模型决策文字时才开新步骤。
   * 上一个工具已经完成但模型还没输出新决策时，后续工具继续归到当前步骤，
   * 避免“每个 execute 一个节点”的长列表。
   */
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
      steps.push(current);
    }
    current.status = 'running';
    current.open = false;
    return current;
  }

  /** 只保留近期关键详情和所有失败项，其余通过 operationCount 汇总展示。 */
  function trimHarnessDetails(step: ExecutionStep): void {
    if (step.details.length <= MAX_HARNESS_STEP_DETAILS) return;
    const recent = step.details.slice(-MAX_HARNESS_STEP_DETAILS);
    step.details = step.details.filter((detail) => (
      detail.status === 'error' || recent.includes(detail)
    ));
  }

  function beginHarnessToolDetail(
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

  /**
   * Harness 的 key 工具动作由后端进度桥直接发 tool_action（含 phase/state），
   * 不再经过逐工具的 tool 帧。这个入口既负责建步骤，也负责更新同一次动作的开始/结束。
   */
  function applyHarnessToolAction(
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
      // 兼容旧版只发摘要、且没有先发 tool start 的流：只更新当前活动，不凭摘要造节点。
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

  function finishHarnessToolDetail(turn: ChatTurn, callId: string, state: string): void {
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

  function updateHarnessSubagentDetail(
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
      steps.push(current);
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
    // 某个子 Agent 返回业务错误不代表主流程步骤失败；错误保留在详情里，
    // 当前步骤仍为进行中，避免下一条进度又新建一个步骤。
    current.status = 'running';
    current.open = false;
    turn.executionSteps = steps;
    turn.activity = detail.summary;
  }

  function setCurrentExecutionActivity(turn: ChatTurn, activity: string): void {
    const steps = cloneExecutionSteps(turn);
    const current = steps[steps.length - 1];
    if (!current) return;
    current.activity = activity;
    turn.executionSteps = steps;
  }

  function closeExecutionSteps(turn: ChatTurn, outcome: 'success' | 'error' | 'cancelled'): void {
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

  /** 把高频 token 帧合并到固定刷新节奏，避免每个 SSE 帧都触发整页响应式更新。 */
  function createFrameSink(
    target: Conversation,
    turn: ChatTurn,
    preserveRunId = false,
  ) {
    const STREAM_UI_FLUSH_MS = 50;
    const pending: ChatFrame[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;

    function flush(): void {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (pending.length === 0) return;
      const frames = pending.splice(0, pending.length);
      for (const item of frames) applyFrame(target, turn, item, preserveRunId);
    }

    function schedule(): void {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        flush();
      }, STREAM_UI_FLUSH_MS);
    }

    function enqueue(type: 'delta' | 'thinking', chunk: string): void {
      if (!chunk) return;
      const last = pending[pending.length - 1];
      if (last?.type === type) {
        last.data.text = `${text(last.data.text)}${chunk}`;
      } else {
        pending.push({ type, data: { text: chunk } });
      }
      schedule();
    }

    return {
      consume(frame: ChatFrame): void {
        if (frame.type === 'delta' || frame.type === 'thinking') {
          enqueue(frame.type, text(frame.data.text));
          return;
        }
        flush();
        applyFrame(target, turn, frame, preserveRunId);
      },
      flush,
      dispose(): void {
        if (timer !== null) clearTimeout(timer);
        timer = null;
      },
    };
  }

  /** 发一轮。空文本与「这个 agent 上一条还没答完」都被静默忽略 —— 双击发送不该发出两条。 */
  async function send(rawText: string, attachments: ChatAttachment[] = []): Promise<void> {
    const agent = agentId();
    const content = rawText.trim();
    if ((!content && attachments.length === 0) || !agent) return;
    ensure(agent);
    const target = store[agent];
    // 上一条还没答完、或历史还没读完，都不发：那种情况下"我这个问题属于哪个会话"
    // 本身就是不确定的（会话键可能正被 openSession 改掉）。
    if (target.sending || target.loadingHistory
        || target.turns.some((turn) => turn.status === 'awaiting')) return;

    target.error = '';
    target.turns.push({
      id: nextId('u'), role: 'user', text: content, attachments: [...attachments],
      // 用户这条没有思考过程，两个思考相关字段给「已收起 + 视作已被动过」，
      // 免得以后有人误判「这条消息的思考区还能自动展开」
      thinking: '', thinkingOpen: false, thinkingTouched: true,
      activity: '', runId: '', status: 'done', error: '',
    });
    const isHarness = harness();
    target.turns.push({
      id: nextId('a'), role: 'assistant', text: '',
      harness: isHarness,
      // 过程只留低亮度入口：详细思考默认折叠，不让排查文字占据主阅读区。
      thinking: '', thinkingOpen: false, thinkingTouched: false,
      activity: '', finalized: false, processNotes: [], processOpen: false,
      executionSteps: [], executionOpen: false,
      runId: '', status: 'streaming', error: '',
    });
    // 取出来的是响应式代理，后面所有帧都改这一个对象，不再回头按 id 找
    const reply = target.turns[target.turns.length - 1];

    target.sending = true;
    const controller = new AbortController();
    controllers.set(agent, controller);
    const frames = createFrameSink(target, reply);
    try {
      // 登录用户名决定会话记忆分区；服务端安全开启时仍会以 JWT 覆盖客户端值。
      await streamChat(agent, content, attachments, target.sessionId, readCurrentUsername(),
              frames.consume, controller.signal);
      frames.flush();
      // 后端正常收口一定会发 done；这里兜的是「流被中间层掐断」的情况
      // （代理超时、后端重启），不兜的话气泡会永远停在生成中。
      if (reply.status === 'streaming') reply.status = 'done';
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') {
        // 用户自己按的停止，不是故障：已收到的内容留在页面上
        settleAbort(reply);
      } else {
        frames.flush();
        reply.status = 'error';
        applyFailure(reply, chatFailureFromCause(cause));
      }
    } finally {
      frames.dispose();
      // 只有句柄还是自己时才收口：停止后用户可能已经立刻发出下一轮，
      // 旧请求的 finally 不能把新请求的 sending 状态清掉。
      if (controllers.get(agent) === controller) {
        target.sending = false;
        controllers.delete(agent);
      }
      reply.activity = '';
    }
  }

  /**
   * 提交当前工具确认决定并恢复执行。
   *
   * <p>确认期间继续复用同一条 assistant turn；恢复流的新 run 帧记到
   * continuationRunId，执行链路入口会指向批准之后真正继续运行的链路。
   */
  async function confirm(decisions: ToolConfirmationDecision[]): Promise<void> {
    const agent = agentId();
    if (!agent || !decisions.length) return;
    ensure(agent);
    const target = store[agent];
    if (target.sending || target.loadingHistory) return;

    let reply: ChatTurn | undefined;
    for (let i = target.turns.length - 1; i >= 0; i -= 1) {
      if (target.turns[i].status === 'awaiting' && target.turns[i].confirmation) {
        reply = target.turns[i];
        break;
      }
    }
    if (!reply?.confirmation) return;
    const confirmation = reply.confirmation;
    target.error = '';
    target.sending = true;
    reply.status = 'streaming';
    reply.activity = '正在恢复已确认的工具调用…';
    reply.confirmation = null;
    reply.externalApproval = false;

    const controller = new AbortController();
    controllers.set(agent, controller);
    let handedOff = false;
    const frames = createFrameSink(target, reply!, true);
    try {
      await streamConfirm(
        agent,
        confirmation.confirmationId,
        target.sessionId,
        target.userId || readCurrentUsername(),
        decisions,
        frames.consume,
        controller.signal,
      );
      frames.flush();
      if (reply.status === 'streaming') reply.status = 'done';
      approvalBaselines.delete(confirmation.confirmationId);
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') {
        settleAbort(reply);
      } else if (confirmationAlreadyHandled(cause)) {
        /*
         * 管理员审批与本人确认并发时只有一个能消费工单。落败的一方不要显示
         * “请稍后刷新”：把等待确认状态放回去，交给外部审批轮询立即接上恢复 run。
         */
        reply.confirmation = confirmation;
        reply.status = 'awaiting';
        reply.activity = '等待确认工具调用';
        target.sending = false;
        handedOff = true;
        void refreshPendingConfirmation();
      } else {
        frames.flush();
        reply.status = 'error';
        applyFailure(reply, chatFailureFromCause(cause));
        approvalBaselines.delete(confirmation.confirmationId);
      }
    } finally {
      frames.dispose();
      if (!handedOff) {
        target.sending = false;
        approvalBaselines.delete(confirmation.confirmationId);
      }
      if (controllers.get(agent) === controller) controllers.delete(agent);
      if (!handedOff) reply.activity = '';
    }
  }

  /**
   * 管理员在当前聊天页直接处理 ADMIN 工单。
   *
   * <p>审批接口落库后立即返回，后台任务负责恢复执行。这里不把提示停在
   * “稍后重新打开会话”，而是马上把当前轮切到恢复执行态；随后由原对话页轮询
   * 新增 run，执行完成后自动回放完整对话并挂出执行链路。
   */
  async function approveAsAdministrator(
    decisions: ToolConfirmationDecision[],
    note = '',
  ): Promise<string> {
    const agent = agentId();
    if (!agent || !decisions.length) return '';
    if (!isToolApprover()) {
      throw new Error('当前账号没有工具审批权限，请等待管理员在“工具审批”页面处理');
    }
    ensure(agent);
    const target = store[agent];
    let reply: ChatTurn | undefined;
    for (let i = target.turns.length - 1; i >= 0; i -= 1) {
      const item = target.turns[i];
      if (item.status === 'awaiting' && item.confirmation?.approvalMode === 'ADMIN') {
        reply = item;
        break;
      }
    }
    if (!reply?.confirmation) return '';
    const confirmation = reply.confirmation;
    target.error = '';
    target.sending = true;
    await captureApprovalBaseline(target, reply, confirmation);
    try {
      const result = await platformGovernanceApi.decideToolApproval(
        confirmation.confirmationId,
        decisions.map((decision) => ({
          toolCallId: decision.toolCallId,
          approved: decision.approved,
          applyToolRule: Boolean(decision.applyToolRule),
        })),
        note,
      );
      // 保留 confirmation 供轮询按 confirmationId 找基线；status 已离开 awaiting，
      // 所以待确认弹窗会立刻关闭，页面恢复为正常对话并显示正在恢复执行。
      reply.externalApproval = true;
      reply.status = 'streaming';
      reply.activity = '审批已提交，正在恢复执行…';
      reply.notice = '';
      return result.message || '审批已提交，正在恢复执行';
    } catch (cause) {
      target.error = describe(cause);
      throw cause;
    } finally {
      if (!reply.externalApproval) target.sending = false;
    }
  }

  /**
   * 停止当前 agent 的回答：页面立即断开 SSE 并保留已收到的内容，同时提交服务端取消。
   * 服务端收到取消后由执行协调器取消上游订阅，trace 以 CANCELLED 收口并保留半截输出。
   */
  async function stop(): Promise<void> {
    const agent = agentId();
    if (!agent) return;
    const target = store[agent];
    if (!target) return;
    let reply: ChatTurn | undefined;
    for (let i = target.turns.length - 1; i >= 0; i -= 1) {
      const turn = target.turns[i];
      if (turn.role === 'assistant' && (turn.status === 'streaming' || turn.status === 'stopping')) {
        reply = turn;
        break;
      }
    }
    const controller = controllers.get(agent);
    /*
     * 兜底：done 已把消息状态改成完成，但传输层异常地没有结束。
     * 此时 send() 的 finally 还没跑，页面上仍显示停止按钮；
     * 这里主动断开旧连接并释放 sending，避免“点停止没有任何反应”。
     */
    if (!reply) {
      controller?.abort();
      controllers.delete(agent);
      target.sending = false;
      return;
    }
    if (reply.status === 'cancelled') return;

    const cancelRunId = reply.continuationRunId || reply.runId;
    // 立即在本地收口：不再等待服务端 interrupt / SSE done，避免页面继续滚动输出。
    if (reply.harness) {
      closeExecutionSteps(reply, 'cancelled');
      persistExecutionState(target, reply);
    }
    reply.status = 'cancelled';
    reply.activity = '';
    reply.error = '';
    reply.confirmation = null;
    reply.externalApproval = false;
    reply.notice = '';
    target.error = '';
    target.sending = false;
    controllers.delete(agent);
    controller?.abort();
    clearPersistedRun(agent, cancelRunId || undefined);

    // 极早期停止：run 帧尚未回来，服务端还没有可定位的 run，断开连接即可。
    if (!cancelRunId) return;

    try {
      await cancelChatRun(
        agent,
        cancelRunId,
        target.userId || readCurrentUsername() || CONSOLE_USER_ID,
      );
    } catch (cause) {
      // 本地已经停止输出；服务端取消失败时给出明确提示，避免用户误以为后台一定停了。
      if (reply.status === 'cancelled') {
        target.error = `已停止本地显示，但服务端取消请求未送达：${describe(cause)}`;
      }
    }
  }

  /**
   * 新对话：清空当前 agent 的消息与会话键。
   *
   * 只清这一个 agent 的：别的 agent 的对话跟这次点击没关系。
   * 会话键一定要清，否则新对话会续进上一个会话的记忆里。
   */
  function reset(): void {
    abortTransport(agentId());
    const target = store[agentId()];
    if (!target) return;
    // 作废在途的那次回放：新对话开始了，它不该再往空列表里铺上一个会话的内容
    openSeq.set(agentId(), (openSeq.get(agentId()) ?? 0) + 1);
    clearApprovalTracking(target);
    clearPersistedRun(agentId());
    target.turns = [];
    target.sessionId = '';
    target.userId = '';
    target.error = '';
    target.loadingHistory = false;
    target.loadingEarlier = false;
    target.hasMoreHistory = false;
    target.historyOffset = 0;
    target.oldestHistoryMessageId = '';
  }

  /**
   * 打开一条历史会话：把会话键换成它，再把当时的对话内容铺上来。
   *
   * <p><b>先 stop() 再改键</b>：这次点击的语义是"换一个会话"，让上一轮的回答继续往
   * 新会话里写字，是这里唯一不可接受的中间态。stop 只掐连接不清内容，
   * 被停掉那条消息的半截正文留在它自己的会话里（切回去还在）。
   *
   * <p>先清空 turns 再 await，而不是等结果回来再一次性替换：否则加载期间页面上
   * 还摆着上一个会话的对话，用户会以为"点了没反应"。
   *
   * <p>userId / sessionId 直接取自 run 表的聚合结果（两个独立列），不需要
   * 从 {@code <userId>:<sessionId>} 拼串里拆 —— 那是状态表的形态，不是 run 表的。
   * 把这两个值原样传回 chat 接口，就会落到同一个记忆分区里，也就是"接着这条会话继续聊"。
   */
  async function openSession(targetUserId: string, targetSessionId: string): Promise<void> {
    const agent = agentId();
    if (!agent || !targetUserId || !targetSessionId) return;
    ensure(agent);
    const target = store[agent];

    /*
     * 这次打开的序号。左栏里连点两条会话是完全可能的，而两次取数的先后
     * **不由点击顺序决定** —— 没有这个序号的话，先点的那条如果后回来，
     * 会把后点那条的内容覆盖掉，页面上表现为"点了 A，显示的是 B"。
     * 只有序号还是最新的那次才允许写回结果（含清 loadingHistory）。
     */
    const seq = (openSeq.get(agent) ?? 0) + 1;
    openSeq.set(agent, seq);

    abortTransport(agent);
    clearApprovalTracking(target);
    target.sessionId = targetSessionId;
    target.userId = targetUserId;
    target.turns = [];
    target.error = '';
    target.loadingHistory = true;
    target.loadingEarlier = false;
    target.hasMoreHistory = false;
    target.historyOffset = 0;
    target.oldestHistoryMessageId = '';
    try {
      const page = await loadConversationPage(agent, targetUserId, targetSessionId, {
        limit: CHAT_HISTORY_PAGE_SIZE,
        idOffset: 0,
      });
      if (openSeq.get(agent) !== seq) return;
      target.turns = page.turns;
      restoreExecutionStates(agent, targetUserId, targetSessionId, target.turns);
      target.hasMoreHistory = page.hasMore;
      target.historyOffset = page.messageCount;
      target.oldestHistoryMessageId = page.oldestMessageId ?? '';
    } catch (cause) {
      // 读历史失败不是致命错误：会话键已经切过去了，用户仍然可以直接接着聊。
      // 所以只把原因挂到页面级错误上，不把状态回滚 —— 回滚会让"接着聊"也没了。
      if (openSeq.get(agent) !== seq) return;
      target.error = describe(cause);
    } finally {
      if (openSeq.get(agent) === seq) target.loadingHistory = false;
    }
  }

  /**
   * 页面重载或重新进入后接回后台 run：不再向模型发一次请求，只按 runId
   * 重新订阅服务端回放并恢复未完成的回答。
   */
  async function restoreActiveRun(
    restoreTarget?: { userId: string; sessionId: string },
  ): Promise<void> {
    const agent = agentId();
    if (!agent) return;
    ensure(agent);
    const target = store[agent];
    if (target.sending || target.loadingHistory || target.restoring) return;
    const saved = readPersistedRun(agent);
    if (!saved) return;
    const expected = restoreTarget;
    if (expected && (saved.sessionId !== expected.sessionId || saved.userId !== expected.userId)) {
      return;
    }
    target.restoring = true;
    const restoreBaseSeq = openSeq.get(agent) ?? 0;
    try {

      let execution;
      try {
        execution = await fetchRunExecution(agent, saved.runId);
      } catch {
        clearPersistedRun(agent, saved.runId);
        await openSession(saved.userId, saved.sessionId);
        return;
      }
      if (agentId() !== agent) return;
      if ((openSeq.get(agent) ?? 0) !== restoreBaseSeq) return;
      if (execution.terminal) {
        clearPersistedRun(agent, saved.runId);
        await openSession(saved.userId, saved.sessionId);
        return;
      }

    const seq = (openSeq.get(agent) ?? 0) + 1;
    openSeq.set(agent, seq);
    clearApprovalTracking(target);
    target.sessionId = saved.sessionId;
    target.userId = saved.userId;
    target.turns = [];
    target.error = '';
    target.loadingHistory = true;
    target.hasMoreHistory = false;
    target.historyOffset = 0;
    target.oldestHistoryMessageId = '';
    try {
      const page = await loadConversationPage(agent, saved.userId, saved.sessionId, {
        limit: CHAT_HISTORY_PAGE_SIZE,
        idOffset: 0,
      });
      if (openSeq.get(agent) !== seq || agentId() !== agent) return;
      target.turns = page.turns;
      target.hasMoreHistory = page.hasMore;
      target.historyOffset = page.messageCount;
      target.oldestHistoryMessageId = page.oldestMessageId ?? '';
    } catch {
      if (openSeq.get(agent) !== seq || agentId() !== agent) return;
      // 归档尚未写入时仍可用本机保存的提问恢复出页面骨架。
    } finally {
      if (openSeq.get(agent) === seq) target.loadingHistory = false;
    }

    const currentTurnArchived = Boolean(saved.turnId && target.turns.some((turn) => (
      turn.role === 'assistant' && turn.turnId === saved.turnId
    )));
    if (currentTurnArchived) {
      // run 在“查状态→读历史”的窗口里刚好结束：历史已经收口，不能再补提问或重放，
      // 否则页面看起来像自动把同一个问题又发送了一遍。
      clearPersistedRun(agent, saved.runId);
      return;
    }
    const currentUserArchived = Boolean(saved.turnId && target.turns.some((turn) => (
      turn.role === 'user' && turn.turnId === saved.turnId
    )));
    const last = target.turns[target.turns.length - 1];
    if (!currentUserArchived && last?.role !== 'user' && saved.userText) {
      target.turns.push({
        id: nextId('u'), role: 'user', text: saved.userText,
        thinking: '', thinkingOpen: false, thinkingTouched: true,
        activity: '', runId: '', status: 'done', error: '',
      });
    }
    const reply: ChatTurn = {
      id: nextId('a'), role: 'assistant', text: '',
      harness: saved.harness || harness(),
      thinking: '', thinkingOpen: false, thinkingTouched: false,
      activity: '', finalized: false, processNotes: [], processOpen: false,
      executionSteps: [], executionOpen: false,
      runId: saved.runId, status: 'streaming', error: '',
    };
    target.turns.push(reply);
    target.sending = true;

    const controller = new AbortController();
    controllers.set(agent, controller);
    const frames = createFrameSink(target, reply, true);
    try {
      await streamRun(agent, saved.runId, frames.consume, controller.signal);
      frames.flush();
      if (reply.status === 'streaming') reply.status = 'done';
    } catch (cause) {
      frames.flush();
      if (cause instanceof Error && cause.name === 'AbortError') {
        settleAbort(reply);
      } else {
        reply.status = 'error';
        applyFailure(reply, chatFailureFromCause(cause));
        if (cause instanceof ApiError && cause.status === 404) {
          clearPersistedRun(agent, saved.runId);
        }
      }
      } finally {
        frames.dispose();
        if (controllers.get(agent) === controller) {
          target.sending = false;
          controllers.delete(agent);
        }
        reply.activity = '';
      }
    } finally {
      target.restoring = false;
    }
  }

  async function loadEarlier(): Promise<void> {
    const agent = agentId();
    if (!agent) return;
    const target = store[agent];
    if (!target || target.loadingHistory || target.loadingEarlier
        || !target.hasMoreHistory || !target.sessionId || !target.userId) {
      return;
    }
    const seq = openSeq.get(agent) ?? 0;
    const session = target.sessionId;
    target.loadingEarlier = true;
    try {
      const page = await loadConversationPage(agent, target.userId, session, {
        limit: CHAT_HISTORY_PAGE_SIZE,
        offset: target.historyOffset,
        beforeMessageId: target.oldestHistoryMessageId || undefined,
        idOffset: target.historyOffset,
      });
      if (store[agent] !== target || openSeq.get(agent) !== seq
          || target.sessionId !== session) {
        return;
      }
      const known = new Set(target.turns.map((turn) => turn.id));
      const older = page.turns.filter((turn) => !known.has(turn.id));
      restoreExecutionStates(agent, target.userId, session, older);
      target.turns = [...older, ...target.turns];
      target.historyOffset += page.messageCount;
      if (page.oldestMessageId) target.oldestHistoryMessageId = page.oldestMessageId;
      target.hasMoreHistory = page.hasMore && older.length > 0;
    } catch (cause) {
      if (store[agent] === target && openSeq.get(agent) === seq) {
        target.error = describe(cause);
      }
    } finally {
      if (store[agent] === target && openSeq.get(agent) === seq
          && target.sessionId === session) {
        target.loadingEarlier = false;
      }
    }
  }

  /** 换会话 / 新对话时清掉旧确认的基线，避免把上一轮的 run 误认成本次恢复。 */
  function clearApprovalTracking(target: Conversation): void {
    for (const turn of target.turns) {
      if (turn.confirmation) approvalBaselines.delete(turn.confirmation.confirmationId);
    }
  }

  /**
   * 在审批前记下会话已有的 runId。之后出现的第一条新 run 就是审批恢复执行。
   * 这一步失败不阻止审批，轮询会在下一次获取会话时补齐基线。
   */
  async function captureApprovalBaseline(
    target: Conversation,
    reply: ChatTurn,
    confirmation: ChatConfirmation,
    prefetched?: { runs: Array<{ runId: string }> },
  ): Promise<void> {
    if (approvalBaselines.has(confirmation.confirmationId)) return;
    const currentUser = target.userId || readCurrentUsername();
    if (!currentUser || !target.sessionId) return;
    try {
      const detail = prefetched ?? await fetchSessionDetail(currentUser, target.sessionId);
      if (approvalBaselines.has(confirmation.confirmationId)) return;
      const baseline = new Set(detail.runs.map((run) => run.runId));
      if (reply.runId) baseline.add(reply.runId);
      approvalBaselines.set(confirmation.confirmationId, baseline);
    } catch {
      // 基线获取失败时保留待确认状态，由下一次轮询继续。
    }
  }

  /**
   * 外部审批后的恢复 run 收口：尽量从状态存储回放完整对话，并把继续执行链路
   * 挂到最后一轮回答上。没有状态存储时仍保留当前对话，不把页面卡在确认弹窗里。
   */
  async function completeExternalRun(
    agent: string,
    target: Conversation,
    reply: ChatTurn,
    runId: string,
    status: string,
    reason: string | null = null,
  ): Promise<void> {
    reply.confirmation = null;
    reply.externalApproval = false;
    reply.continuationRunId = runId;
    reply.activity = '';
    reply.notice = '';
    target.sending = false;
    const normalized = status.toUpperCase();
    if (normalized === 'FAILED' || normalized === 'ORPHANED' || normalized === 'ERROR') {
      reply.status = 'error';
      reply.error = reason || '审批已处理，但执行失败';
      return;
    }
    if (normalized === 'CANCELLED') {
      reply.status = 'cancelled';
      reply.error = '';
      return;
    }
    try {
      const currentUser = target.userId || readCurrentUsername();
      const page = currentUser && target.sessionId
        ? await loadConversationPage(agent, currentUser, target.sessionId, {
          limit: CHAT_HISTORY_PAGE_SIZE,
          idOffset: 0,
        })
        : { turns: [], hasMore: false, oldestMessageId: null, messageCount: 0 };
      const loaded = page.turns;
      if (loaded.length > 0) {
        restoreExecutionStates(agent, currentUser, target.sessionId, loaded);
        const lastAssistant = [...loaded].reverse().find((item) => item.role === 'assistant');
        if (lastAssistant) {
          lastAssistant.continuationRunId = runId;
          lastAssistant.status = 'done';
          lastAssistant.activity = '';
          lastAssistant.error = '';
          lastAssistant.notice = '';
        }
        target.turns = loaded;
        target.hasMoreHistory = page.hasMore;
        target.historyOffset = page.messageCount;
        target.oldestHistoryMessageId = page.oldestMessageId ?? '';
        target.loadingEarlier = false;
        return;
      }
    } catch {
      // 读取回放失败不能把已经完成的执行重新变成错误：保留当前轮与链路入口即可。
    }
    reply.status = 'done';
    reply.error = '';
    if (!reply.text) reply.activity = '审批已处理，执行完成';
  }

  /**
   * 管理员（可能来自审批中心或另一台设备）批准后，原对话页通过会话新增 run
   * 发现恢复执行，立即关闭确认弹窗并转入正常对话 / 执行链路状态。
   */
  async function refreshPendingConfirmation(): Promise<'idle' | 'pending' | 'resolved'> {
    const agent = agentId();
    const target = store[agent];
    if (!agent || !target) return 'idle';

    let reply: ChatTurn | undefined;
    for (let i = target.turns.length - 1; i >= 0; i -= 1) {
      const candidate = target.turns[i];
      if ((candidate.status === 'awaiting' && candidate.confirmation) || candidate.externalApproval) {
        reply = candidate;
        break;
      }
    }
    if (!reply) return 'idle';

    // 已定位恢复 run：直接查执行状态，终态后回放完整会话。
    if (reply.externalApproval && reply.continuationRunId) {
      try {
        const view = await fetchRunExecution(agent, reply.continuationRunId);
        if (store[agent] !== target || !target.turns.includes(reply)) return 'idle';
        if (view.terminal) {
          await completeExternalRun(
            agent,
            target,
            reply,
            reply.continuationRunId,
            view.status,
            view.statusReason,
          );
          return 'resolved';
        }
        reply.status = 'streaming';
        reply.activity = '审批已通过，正在继续执行…';
        return 'pending';
      } catch {
        return 'pending';
      }
    }

    const confirmation = reply.confirmation;
    if (!confirmation) return 'idle';
    if (!reply.externalApproval && confirmation.expiresAtMs > 0 && Date.now() > confirmation.expiresAtMs) {
      reply.status = 'error';
      reply.error = '工具调用确认已过期，请重新发起本次调用';
      reply.confirmation = null;
      reply.activity = '';
      approvalBaselines.delete(confirmation.confirmationId);
      return 'resolved';
    }

    const currentUser = target.userId || readCurrentUsername();
    if (!currentUser || !target.sessionId) return 'pending';
    try {
      const detail = await fetchSessionDetail(currentUser, target.sessionId);
      if (store[agent] !== target || !target.turns.includes(reply)) return 'idle';
      if (!reply.externalApproval && reply.status !== 'awaiting') return 'idle';
      if (!approvalBaselines.has(confirmation.confirmationId)) {
        await captureApprovalBaseline(target, reply, confirmation, detail);
        return 'pending';
      }
      const known = approvalBaselines.get(confirmation.confirmationId)!;
      const continuation = detail.runs.find((run) => !known.has(run.runId));
      if (!continuation) return 'pending';

      approvalBaselines.delete(confirmation.confirmationId);
      reply.confirmation = null;
      reply.externalApproval = true;
      reply.continuationRunId = continuation.runId;
      reply.status = 'streaming';
      reply.activity = '工具调用已批准，正在继续执行…';
      reply.notice = '';
      target.sending = true;

      if (continuation.status === 'success') {
        await completeExternalRun(agent, target, reply, continuation.runId, 'DONE');
        return 'resolved';
      }
      if (continuation.status === 'failed') {
        await completeExternalRun(agent, target, reply, continuation.runId, 'FAILED', continuation.error);
        return 'resolved';
      }
      return 'pending';
    } catch {
      return 'pending';
    }
  }

  /**
   * 审批中心的即时通知：后台恢复已经排队，立刻把原对话从“等确认”切回正常对话。
   * 跨浏览器仍由 refreshPendingConfirmation 轮询兜底。
   */
  function applyExternalApproval(event: ToolApprovalResolvedEvent): boolean {
    const agent = agentId();
    if (!agent || event.agentId !== agent) return false;
    const target = store[agent];
    if (!target) return false;
    if (event.userId && target.userId && event.userId !== target.userId) return false;
    if (event.sessionId && target.sessionId && event.sessionId !== target.sessionId) return false;

    let reply: ChatTurn | undefined;
    for (let i = target.turns.length - 1; i >= 0; i -= 1) {
      const turn = target.turns[i];
      if (turn.confirmation?.confirmationId === event.confirmationId) {
        reply = turn;
        break;
      }
    }
    if (!reply) return false;

    if (event.runId) reply.continuationRunId = event.runId;
    const status = event.status.toUpperCase();
    if (status === 'CANCELLED') {
      approvalBaselines.delete(event.confirmationId);
      reply.confirmation = null;
      reply.status = 'cancelled';
      reply.externalApproval = false;
      reply.activity = '';
      target.sending = false;
      return true;
    }
    if (status === 'ERROR' || status === 'FAILED') {
      approvalBaselines.delete(event.confirmationId);
      reply.confirmation = null;
      reply.status = 'error';
      reply.error = '审批已处理，但执行失败';
      reply.externalApproval = false;
      reply.activity = '';
      target.sending = false;
      return true;
    }
    if (status === 'DONE') {
      approvalBaselines.delete(event.confirmationId);
      if (event.output) reply.text += event.output;
      reply.confirmation = null;
      reply.status = 'done';
      reply.externalApproval = false;
      reply.activity = reply.text ? '' : '审批已处理，执行完成';
      reply.notice = '';
      reply.error = '';
      target.sending = false;
      return true;
    }

    // 服务端已受理并排队后台恢复：保留 confirmation 供轮询确认工单，但 status
    // 离开 awaiting 后待确认弹窗会立即消失，画面回到正常对话。
    reply.externalApproval = true;
    reply.status = 'streaming';
    reply.activity = '审批已提交，正在恢复执行…';
    reply.notice = '';
    target.sending = true;
    return true;
  }

  return {
    turns, sessionId, userId, sending, loadingHistory, loadingEarlier, hasMoreHistory, error, lastTurn,
    pendingConfirmation, externalApprovalPending,
    send, confirm, approveAsAdministrator, stop, reset, openSession, restoreActiveRun, loadEarlier,
    refreshPendingConfirmation, applyExternalApproval,
  };
}

function confirmationAlreadyHandled(cause: unknown): boolean {
  const message = describe(cause);
  return message.includes('已被其他请求处理')
    || message.includes('已处理或已过期')
    || message.includes('确认请求不存在');
}

function abortTransport(agent: string): void {
  if (!agent) return;
  controllers.get(agent)?.abort();
}

function settleAbort(turn: ChatTurn): void {
  if (turn.status !== 'cancelled' && turn.status !== 'stopping') turn.status = 'done';
}

function parseConfirmation(data: Record<string, unknown>): ChatConfirmation | null {
  const confirmationId = text(data.confirmationId);
  const replyId = text(data.replyId);
  const expiresAtMs = typeof data.expiresAtMs === 'number' ? data.expiresAtMs : 0;
  const rawMode = text(data.approvalMode);
  const approvalMode = rawMode === 'ADMIN' ? 'ADMIN' : 'SELF';
  if (!confirmationId || !Array.isArray(data.tools)) return null;
  const tools = data.tools.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const tool = item as Record<string, unknown>;
    const toolCallId = text(tool.toolCallId);
    const name = text(tool.name);
    if (!toolCallId || !name) return [];
    return [{
      toolCallId,
      name,
      input: typeof tool.input === 'object' && tool.input !== null
        ? tool.input as Record<string, unknown>
        : {},
      state: typeof tool.state === 'string' ? tool.state : null,
    }];
  });
  if (!tools.length) return null;
  return { confirmationId, replyId, approvalMode, tools, expiresAtMs };
}

function nextId(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

/** 帧字段是 unknown，取值统一过这里，省掉满屏的 as string。 */
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 过程摘要只给人一个“刚做了什么”的线索，不承担正文和排障用途。 */
function compactProcessText(raw: string): string {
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

/**
 * 把异常翻成人能看的一句话。
 *
 * 直接用 `cause.message`：后端的失败响应体里已经写清了原因（哪个 agent 不存在、
 * 消息为什么被拒），apiClient 的 readApiFailure 会把它读成 ApiError.message。
 * 这里再按状态码猜一遍就是两处维护 —— 后端改文案前端不跟，而且猜错了会把排查
 * 方向带偏（这条文案原先就把"新建 agent 没热装配"显示成了"agent 不存在或未装配"，
 * 看着像请求发错了地方）。ApiError 继承自 Error，所以一个分支就够。
 */
function describe(cause: unknown): string {
  return userFacingErrorMessage(cause);
}

function applyFailure(
  turn: ChatTurn,
  failure: ReturnType<typeof chatFailureFromCause>,
): void {
  turn.error = failure.message;
  // 普通错误仍走原有的一行摘录；权限拒绝交给页面渲染专门的引导卡片。
  turn.failure = failure.kind === 'permission_denied' ? failure : undefined;
}
