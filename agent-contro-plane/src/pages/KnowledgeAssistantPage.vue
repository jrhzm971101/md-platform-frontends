<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import { ArrowRight, Check, CopyDocument, RefreshRight } from '@element-plus/icons-vue';
import { listAgentOptions, listModels } from '@/api/controlplane';
import type { ModelRow } from '@/api/controlplane/types';
import {
  streamRagAnswer,
  getRagResource,
  type RagAnswerMode,
  type RagAnswerResponse,
  type RagResource,
  type RagSearchHit,
} from '@/api/rag';
import ChatComposer from '@/components/ChatComposer.vue';
import ChatMarkdown from '@/components/ChatMarkdown.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import { readCurrentUsername } from '@/lib/auth';
import { formatRelative } from '@/lib/format';
import { queryKeys } from '@/lib/queryKeys';
import {
  permissionErrorMessage,
  userFacingErrorFromFrame,
  userFacingErrorMessage,
} from '@/lib/userFacingError';

interface KnowledgeAnswer {
  id: string;
  query: string;
  mode: RagAnswerMode;
  modelRef: string;
  agentId: string;
  sessionId: string;
  status: 'loading' | 'success' | 'error' | 'cancelled';
  response: RagAnswerResponse | null;
  streamText: string;
  streamResources: RagResource[];
  error: string;
}

interface KnowledgeSession {
  id: string;
  title: string;
  mode: RagAnswerMode;
  modelRef: string;
  agentId: string;
  /** 仅智能体问答使用；标准问答始终为空。 */
  agentSessionId: string;
  createdAt: number;
  updatedAt: number;
  answers: KnowledgeAnswer[];
}

interface PersistedKnowledgeState {
  version: 3;
  activeMode: RagAnswerMode;
  activeSessionIdByMode: Record<RagAnswerMode, string>;
  sessions: KnowledgeSession[];
}

interface PersistedKnowledgeStateV2 {
  version: 2;
  activeSessionId: string;
  sessions: KnowledgeSession[];
}

interface PersistedKnowledgeStateV1 {
  version: 1;
  mode: RagAnswerMode;
  modelRef: string;
  agentId: string;
  agentSessionId: string;
  answers: KnowledgeAnswer[];
}

const PERSISTENCE_VERSION = 3 as const;
const ANSWER_LIMIT = 12;
const SESSION_LIMIT = 20;
const storageKey = () =>
  `agent-control-plane:knowledge-assistant:${readCurrentUsername() || 'anonymous'}`;

function createSessionId(): string {
  return `ks-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeAnswers(value: unknown): KnowledgeAnswer[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item.id === 'string' && typeof item.query === 'string')
    .slice(-ANSWER_LIMIT)
    .map((item) => ({
      ...item,
      status: item.status === 'loading' ? 'cancelled' as const : item.status,
      error: item.status === 'loading' ? '' : item.error,
      streamText: '',
      streamResources: [],
    }));
}

function normalizeSession(value: Partial<KnowledgeSession>): KnowledgeSession | null {
  if (!value || typeof value.id !== 'string') return null;
  const answers = normalizeAnswers(value.answers);
  return {
    id: value.id,
    title: typeof value.title === 'string' && value.title.trim()
      ? value.title
      : answers[0]?.query || '新对话',
    mode: value.mode === 'AGENT' ? 'AGENT' : 'MODEL',
    modelRef: typeof value.modelRef === 'string' ? value.modelRef : '',
    agentId: typeof value.agentId === 'string' ? value.agentId : '',
    agentSessionId: typeof value.agentSessionId === 'string' ? value.agentSessionId : '',
    createdAt: typeof value.createdAt === 'number' ? value.createdAt : Date.now(),
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : Date.now(),
    answers,
  };
}

function createSession(source?: Partial<KnowledgeSession>): KnowledgeSession {
  const now = Date.now();
  return normalizeSession({
    id: typeof source?.id === 'string' && source.id ? source.id : createSessionId(),
    title: '新对话',
    mode: source?.mode === 'AGENT' ? 'AGENT' : 'MODEL',
    modelRef: source?.modelRef ?? '',
    agentId: source?.agentId ?? '',
    agentSessionId: '',
    createdAt: typeof source?.createdAt === 'number' ? source.createdAt : now,
    updatedAt: typeof source?.updatedAt === 'number' ? source.updatedAt : now,
    answers: source?.answers ?? [],
  })!;
}

/**
 * v1/v2 允许在同一会话内直接切换 mode。迁移时按每条回答的实际 mode 拆分，
 * 防止历史消息在升级后继续串到另一种问答模式。
 */
function splitLegacySessions(value: Partial<KnowledgeSession>): KnowledgeSession[] {
  if (!value || typeof value.id !== 'string' || !value.id) return [];
  const answers = normalizeAnswers(value.answers);
  if (!answers.length) {
    return [normalizeSession({ ...value, mode: value.mode === 'AGENT' ? 'AGENT' : 'MODEL' })]
      .filter((session): session is KnowledgeSession => session !== null);
  }

  const groups: Record<RagAnswerMode, KnowledgeAnswer[]> = {
    MODEL: answers.filter((answer) => answer.mode === 'MODEL'),
    AGENT: answers.filter((answer) => answer.mode === 'AGENT'),
  };
  const presentModes = (['MODEL', 'AGENT'] as const)
    .filter((mode) => groups[mode].length > 0);
  return presentModes.map((mode) => {
    const modeAnswers = groups[mode];
    const id = presentModes.length === 1 ? value.id! : `${value.id}-${mode}`;
    const last = modeAnswers[modeAnswers.length - 1];
    const session = createSession({
      id,
      title: modeAnswers[0]?.query || value.title || '新对话',
      mode,
      modelRef: mode === 'MODEL'
        ? (last?.modelRef || value.modelRef || '')
        : '',
      agentId: mode === 'AGENT'
        ? (last?.agentId || value.agentId || '')
        : '',
      agentSessionId: mode === 'AGENT' ? (value.agentSessionId || '') : '',
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
      answers: modeAnswers,
    });
    session.title = modeAnswers[0]?.query || value.title || '新对话';
    return session;
  });
}

function stateFromSessions(
  input: KnowledgeSession[],
  preferredMode: RagAnswerMode = 'MODEL',
  preferredIds: Partial<Record<RagAnswerMode, string>> = {},
): PersistedKnowledgeState {
  const rows = input
    .map(normalizeSession)
    .filter((session): session is KnowledgeSession => session !== null);

  for (const mode of ['MODEL', 'AGENT'] as const) {
    if (!rows.some((session) => session.mode === mode)) {
      rows.push(createSession({ mode }));
    }
  }

  const sessions = (['MODEL', 'AGENT'] as const)
    .flatMap((mode) => rows
      .filter((session) => session.mode === mode)
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, SESSION_LIMIT));
  const activeSessionIdByMode = {} as Record<RagAnswerMode, string>;
  for (const mode of ['MODEL', 'AGENT'] as const) {
    const modeSessions = sessions.filter((session) => session.mode === mode);
    const preferred = preferredIds[mode] || '';
    const selected = modeSessions.find((session) => session.id === preferred)
      ?? modeSessions.find((session) => session.id.startsWith(`${preferred}-`))
      ?? modeSessions[0];
    activeSessionIdByMode[mode] = selected?.id || '';
  }
  return {
    version: PERSISTENCE_VERSION,
    activeMode: preferredMode === 'AGENT' ? 'AGENT' : 'MODEL',
    activeSessionIdByMode,
    sessions,
  };
}

function readPersistedState(): PersistedKnowledgeState | null {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.version === 1) {
      const legacy = parsed as unknown as PersistedKnowledgeStateV1;
      const answers = normalizeAnswers(legacy.answers);
      const migrated = splitLegacySessions({
        id: 'knowledge-v1',
        title: answers[0]?.query || '新对话',
        mode: legacy.mode,
        modelRef: legacy.modelRef,
        agentId: legacy.agentId,
        agentSessionId: legacy.agentSessionId ?? '',
        answers,
      });
      return stateFromSessions(
        migrated,
        legacy.mode === 'AGENT' ? 'AGENT' : 'MODEL',
        { [legacy.mode === 'AGENT' ? 'AGENT' : 'MODEL']: 'knowledge-v1' },
      );
    }
    if (parsed.version === 2) {
      const legacy = parsed as unknown as PersistedKnowledgeStateV2;
      if (!Array.isArray(legacy.sessions)) return null;
      const active = legacy.sessions.find((session) => session?.id === legacy.activeSessionId);
      const sessions = legacy.sessions.flatMap(splitLegacySessions);
      if (!sessions.length) return null;
      const activeMode = active?.mode === 'AGENT' ? 'AGENT' : 'MODEL';
      return stateFromSessions(
        sessions,
        activeMode,
        { [activeMode]: legacy.activeSessionId },
      );
    }
    if (parsed.version !== PERSISTENCE_VERSION) return null;
    const current = parsed as unknown as PersistedKnowledgeState;
    if (!Array.isArray(current.sessions)) return null;
    if (!current.sessions.length) return null;
    return stateFromSessions(
      current.sessions,
      current.activeMode === 'AGENT' ? 'AGENT' : 'MODEL',
      current.activeSessionIdByMode,
    );
  } catch {
    return null;
  }
}

const MODE_OPTIONS: Array<{
  value: RagAnswerMode;
  label: string;
  title: string;
  description: string;
}> = [
  {
    value: 'MODEL',
    label: '标准问答',
    title: '标准问答',
    description: '直接基于知识库中的相关内容生成回答，适合快速查询制度、流程和常见问题。',
  },
  {
    value: 'AGENT',
    label: '智能体问答',
    title: '智能体问答',
    description: '由指定智能体结合编排能力生成回答，适合需要多步骤处理的业务问题。',
  },
];
const suggestions = [
  '公司的报销流程是什么？',
  '总结一下最近的项目管理规范',
  '贷款审批需要准备哪些材料？',
  '知识库里有哪些技术架构说明？',
];

const restoredState = readPersistedState();
const initialState = restoredState ?? stateFromSessions([]);
const sessions = ref<KnowledgeSession[]>(initialState.sessions);
const activeMode = ref<RagAnswerMode>(initialState.activeMode);
const activeSessionIdByMode = ref<Record<RagAnswerMode, string>>({
  ...initialState.activeSessionIdByMode,
});
const draftsByMode = ref<Record<RagAnswerMode, string>>({
  MODEL: '',
  AGENT: '',
});
const draft = computed({
  get: () => draftsByMode.value[activeMode.value],
  set: (value: string) => {
    draftsByMode.value[activeMode.value] = value;
  },
});
const scroller = ref<HTMLElement | null>(null);
const copyState = ref('');
const stickToBottom = ref(true);
const stopping = ref(false);
const citationDrawerOpen = ref(false);
const citationSources = ref<RagSearchHit[]>([]);
const sourceDialogOpen = ref(false);
const activeSource = ref<RagSearchHit | null>(null);
const activeSourceIndex = ref(0);
const STICK_THRESHOLD = 80;
let answerSeq = 0;
let copyTimer = 0;
let scrollFrame = 0;
let activeRequest: AbortController | null = null;
const refreshedResources = new Set<string>();

const activeSession = computed(
  () => {
    const currentModeSessions = sessions.value.filter(
      (session) => session.mode === activeMode.value,
    );
    return currentModeSessions.find(
      (session) => session.id === activeSessionIdByMode.value[activeMode.value],
    )
      ?? currentModeSessions[0];
  },
);
const answers = computed(() => activeSession.value?.answers ?? []);
const modeSessions = computed(
  () => sessions.value.filter((session) => session.mode === activeMode.value),
);
const sessionList = computed(
  () => [...modeSessions.value].sort((left, right) => right.updatedAt - left.updatedAt),
);
const mode = computed<RagAnswerMode>(() => activeMode.value);
const modelRef = computed({
  get: () => activeSession.value?.modelRef ?? '',
  set: (value: string) => {
    const session = activeSession.value;
    if (!session) return;
    session.modelRef = value;
    session.updatedAt = Date.now();
  },
});
const agentId = computed({
  get: () => activeSession.value?.agentId ?? '',
  set: (value: string) => {
    const session = activeSession.value;
    if (!session || session.agentId === value) return;
    session.agentId = value;
    // 换智能体就是换上下文分区，旧 agentSessionId 不能再复用。
    session.agentSessionId = '';
    session.updatedAt = Date.now();
  },
});
const agentSessionId = computed({
  get: () => activeSession.value?.agentSessionId ?? '',
  set: (value: string) => {
    const session = activeSession.value;
    if (!session) return;
    session.agentSessionId = value;
    session.updatedAt = Date.now();
  },
});

const agentOptionsQuery = useQuery({
  queryKey: queryKeys.chatAgents,
  queryFn: listAgentOptions,
  enabled: computed(() => mode.value === 'AGENT'),
  staleTime: 60_000,
});

const modelOptionsQuery = useQuery({
  queryKey: queryKeys.models,
  queryFn: listModels,
  enabled: computed(() => mode.value === 'MODEL'),
  staleTime: 60_000,
});

const agentOptions = computed(() => agentOptionsQuery.data.value ?? []);
const modelOptions = computed<ModelRow[]>(
  () => (modelOptionsQuery.data.value ?? []).filter((item) => item.enabled),
);
const busy = computed(() => answers.value.some((item) => item.status === 'loading'));
const canAsk = computed(
  () =>
    Boolean(draft.value.trim())
    && !busy.value
    && (mode.value === 'MODEL' ? Boolean(modelRef.value) : Boolean(agentId.value)),
);
const currentMode = computed(
  () => MODE_OPTIONS.find((item) => item.value === mode.value) ?? MODE_OPTIONS[0],
);

watch(
  [mode, agentOptions],
  () => {
    if (mode.value !== 'AGENT' || !agentOptions.value.length) return;
    if (agentOptions.value.some((item) => item.agentName === agentId.value)) return;
    agentId.value = agentOptions.value[0]?.agentName ?? '';
  },
  { immediate: true },
);

watch(
  [sessions, activeMode, activeSessionIdByMode],
  () => {
    try {
      const state = stateFromSessions(
        sessions.value,
        activeMode.value,
        activeSessionIdByMode.value,
      );
      localStorage.setItem(storageKey(), JSON.stringify(state));
    } catch {
      // 隐私模式或配额不足时仍允许本次页面内继续使用。
    }
  },
  { deep: true, immediate: true },
);

onBeforeUnmount(() => {
  activeRequest?.abort();
  if (copyTimer) window.clearTimeout(copyTimer);
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
});

function updateAnswer(
  sessionId: string,
  answerId: string,
  patch: Partial<KnowledgeAnswer>,
): void {
  const session = sessions.value.find((item) => item.id === sessionId);
  if (!session) return;
  const index = session.answers.findIndex((item) => item.id === answerId);
  if (index >= 0) {
    session.answers[index] = { ...session.answers[index], ...patch };
    session.updatedAt = Date.now();
  }
}

function appendAnswerDelta(sessionId: string, answerId: string, delta: string): void {
  const session = sessions.value.find((item) => item.id === sessionId);
  const answer = session?.answers.find((item) => item.id === answerId);
  if (!session || !answer || !delta) return;
  answer.streamText += delta;
  session.updatedAt = Date.now();
}

function mergeAnswerResource(
  sessionId: string,
  answerId: string,
  resource: RagResource,
): void {
  const session = sessions.value.find((item) => item.id === sessionId);
  const answer = session?.answers.find((item) => item.id === answerId);
  if (!session || !answer) return;
  if (!answer.streamResources.some((item) => item.resourceId === resource.resourceId)) {
    answer.streamResources = [...answer.streamResources, resource];
  }
  session.updatedAt = Date.now();
}

function valueText(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function parseStreamResource(data: Record<string, unknown>): RagResource | null {
  const resourceId = valueText(data.resourceId);
  if (!resourceId) return null;
  return {
    resourceId,
    modality: valueText(data.modality),
    mimeType: valueText(data.mimeType),
    fileName: valueText(data.fileName),
    previewUrl: valueText(data.previewUrl) || null,
    thumbnailUrl: valueText(data.thumbnailUrl) || null,
    pageNumber: typeof data.pageNumber === 'number' ? data.pageNumber : null,
    timeStartMs: typeof data.timeStartMs === 'number' ? data.timeStartMs : null,
    timeEndMs: typeof data.timeEndMs === 'number' ? data.timeEndMs : null,
    caption: valueText(data.caption) || null,
    ocrText: valueText(data.ocrText) || null,
    status: valueText(data.status) || 'READY',
    expiresAtMs: typeof data.expiresAtMs === 'number' ? data.expiresAtMs : null,
  };
}

function onScroll(): void {
  const element = scroller.value;
  if (!element) return;
  stickToBottom.value =
    element.scrollHeight - element.scrollTop - element.clientHeight <= STICK_THRESHOLD;
}

function followBottom(): void {
  stickToBottom.value = true;
  const element = scroller.value;
  if (element) element.scrollTop = element.scrollHeight;
}

function scheduleFollowBottom(): void {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    if (!stickToBottom.value) return;
    const element = scroller.value;
    if (element) element.scrollTop = element.scrollHeight;
  });
}

async function runQuestion(
  query: string,
  existingId = '',
  requestedMode = mode.value,
  requestedAgentId = agentId.value,
  requestedSessionId = requestedMode === 'AGENT' ? agentSessionId.value : '',
  requestedModelRef = modelRef.value,
): Promise<void> {
  if (busy.value) return;
  const cleanQuery = query.trim();
  if (!cleanQuery) return;
  const session = activeSession.value;
  if (!session) return;
  if (requestedMode !== session.mode) return;
  const sessionId = session.id;

  let id = existingId;
  if (!id) {
    answerSeq += 1;
    id = `qa-${Date.now()}-${answerSeq}`;
    if (!session.answers.length) session.title = cleanQuery;
    session.answers.push({
      id,
      query: cleanQuery,
      mode: requestedMode,
      modelRef: requestedMode === 'MODEL' ? requestedModelRef : '',
      agentId: requestedMode === 'AGENT' ? requestedAgentId : '',
      sessionId: requestedSessionId,
      status: 'loading',
      response: null,
      streamText: '',
      streamResources: [],
      error: '',
    });
    session.updatedAt = Date.now();
  } else {
    updateAnswer(sessionId, id, {
      mode: requestedMode,
      modelRef: requestedMode === 'MODEL' ? requestedModelRef : '',
      agentId: requestedMode === 'AGENT' ? requestedAgentId : '',
      sessionId: requestedSessionId,
      status: 'loading',
      response: null,
      streamText: '',
      streamResources: [],
      error: '',
    });
    session.updatedAt = Date.now();
  }

  const controller = new AbortController();
  activeRequest = controller;
  stopping.value = false;
  await nextTick(followBottom);
  let finalResponse: RagAnswerResponse | null = null;
  let streamError = '';
  let streamCancelled = false;
  try {
    await streamRagAnswer({
      query: cleanQuery,
      mode: requestedMode,
      modelRef: requestedMode === 'MODEL' ? requestedModelRef : undefined,
      agentId: requestedMode === 'AGENT' ? requestedAgentId : undefined,
      sessionId: requestedMode === 'AGENT' && requestedSessionId
        ? requestedSessionId
        : undefined,
      limit: 8,
    }, (frame) => {
      if (frame.type === 'resource') {
        const resource = parseStreamResource(frame.data);
        if (resource) mergeAnswerResource(sessionId, id, resource);
        return;
      }
      if (frame.type === 'delta') {
        appendAnswerDelta(sessionId, id, valueText(frame.data.text));
        return;
      }
      if (frame.type === 'result') {
        const candidate = frame.data.response as RagAnswerResponse | undefined;
        if (candidate && Array.isArray(candidate.sources)) {
          finalResponse = {
            ...candidate,
            resources: Array.isArray(candidate.resources) ? candidate.resources : [],
          };
          updateAnswer(sessionId, id, {
            status: 'success',
            response: finalResponse,
            streamText: '',
            streamResources: finalResponse.resources ?? [],
            error: '',
            sessionId: finalResponse.sessionId ?? requestedSessionId,
          });
          if (requestedMode === 'AGENT' && finalResponse.sessionId) {
            session.agentSessionId = finalResponse.sessionId;
          }
        }
        return;
      }
      if (frame.type === 'error' && !streamError) {
        const failure = userFacingErrorFromFrame(frame.data);
        streamError = failure.kind === 'permission_denied'
          ? permissionErrorMessage(failure)
          : failure.message || '知识问答失败';
        return;
      }
      if (frame.type === 'done' && valueText(frame.data.status) === 'CANCELLED') {
        streamCancelled = true;
      }
    }, controller.signal);

    if (!finalResponse) {
      updateAnswer(sessionId, id, {
        status: streamCancelled ? 'cancelled' : 'error',
        response: null,
        error: streamCancelled ? '' : (streamError || '流式回答意外结束，请重试'),
      });
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      updateAnswer(sessionId, id, {
        status: 'cancelled',
        response: null,
        streamText: '',
        streamResources: [],
        error: '',
      });
      return;
    }
    updateAnswer(sessionId, id, {
      status: 'error',
      response: null,
      streamText: '',
      streamResources: [],
      error: userFacingErrorMessage(error),
    });
  } finally {
    if (activeRequest === controller) {
      activeRequest = null;
      stopping.value = false;
    }
    if (
      activeMode.value === requestedMode
      && activeSessionIdByMode.value[requestedMode] === sessionId
    ) {
      await nextTick(scheduleFollowBottom);
    }
  }
}

async function submit(): Promise<void> {
  if (!canAsk.value) return;
  const query = draft.value.trim();
  draft.value = '';
  await runQuestion(query);
}

async function useSuggestion(text: string): Promise<void> {
  if (busy.value) return;
  draft.value = text;
  await submit();
}

async function retryAnswer(item: KnowledgeAnswer): Promise<void> {
  if (busy.value) return;
  await runQuestion(
    item.query,
    item.id,
    item.mode,
    item.agentId || agentId.value,
    item.sessionId,
    item.modelRef || modelRef.value,
  );
}

function stopAnswer(): void {
  if (!activeRequest) return;
  stopping.value = true;
  activeRequest.abort();
}

function newConversation(): void {
  if (busy.value) return;
  const session = createSession({
    mode: mode.value,
    modelRef: modelRef.value,
    agentId: agentId.value,
  });
  sessions.value.push(session);
  activeSessionIdByMode.value[mode.value] = session.id;
  draft.value = '';
  stickToBottom.value = true;
  citationDrawerOpen.value = false;
  sourceDialogOpen.value = false;
}

function switchSession(sessionId: string): void {
  if (busy.value || sessionId === activeSessionIdByMode.value[activeMode.value]) return;
  const session = sessions.value.find((item) => item.id === sessionId);
  if (!session || session.mode !== activeMode.value) return;
  activeSessionIdByMode.value[activeMode.value] = session.id;
  draft.value = '';
  stickToBottom.value = true;
  citationDrawerOpen.value = false;
  sourceDialogOpen.value = false;
  void nextTick(followBottom);
}

function switchMode(next: RagAnswerMode): void {
  if (next === activeMode.value) return;
  // 模式是上下文边界：切换时中止旧请求，响应仍会写回它原来的会话。
  activeRequest?.abort();
  activeMode.value = next;
  const selected = sessions.value.find((session) =>
    session.mode === next
    && session.id === activeSessionIdByMode.value[next]);
  if (!selected) {
    activeSessionIdByMode.value[next] = sessions.value.find(
      (session) => session.mode === next,
    )?.id ?? '';
  }
  stickToBottom.value = true;
  citationDrawerOpen.value = false;
  sourceDialogOpen.value = false;
  void nextTick(followBottom);
}

function modeLabel(value: RagAnswerMode): string {
  return value === 'AGENT' ? '智能体问答' : '标准问答';
}

function sourceChannelLabel(channel: string | null): string {
  return channel === 'wiki' ? 'Wiki' : channel === 'upload' ? '上传文档' : (channel || '知识库');
}

function sourceName(source: RagSearchHit): string {
  return source.title || '未命名文档';
}

function answerResources(item: KnowledgeAnswer): RagResource[] {
  return item.response?.resources?.length
    ? item.response.resources
    : item.streamResources;
}

function resourceLocation(resource: RagResource): string {
  if (resource.modality === 'VIDEO') return '视频';
  if (resource.pageNumber) return `第 ${resource.pageNumber} 页`;
  return resource.mimeType || '知识库资源';
}

function resourceDescription(resource: RagResource, index: number): string {
  return resource.caption || resource.fileName || `知识资源 ${index + 1}`;
}

function replaceResource(
  resources: RagResource[],
  refreshed: RagResource,
): RagResource[] {
  return resources.map((resource) =>
    resource.resourceId === refreshed.resourceId ? refreshed : resource);
}

async function refreshAnswerResource(
  item: KnowledgeAnswer,
  resource: RagResource,
): Promise<void> {
  const key = `answer:${item.id}:${resource.resourceId}`;
  if (refreshedResources.has(key)) return;
  refreshedResources.add(key);
  try {
    const refreshed = await getRagResource(resource.resourceId);
    item.streamResources = replaceResource(item.streamResources, refreshed);
    if (item.response?.resources) {
      item.response.resources = replaceResource(item.response.resources, refreshed);
    }
  } catch {
    // 资源已经被删除或 TOS 暂不可用时保留占位卡片，不递归重试。
  }
}

async function refreshSourceResource(resource: RagResource): Promise<void> {
  const key = `source:${resource.resourceId}`;
  if (refreshedResources.has(key)) return;
  refreshedResources.add(key);
  try {
    const refreshed = await getRagResource(resource.resourceId);
    if (activeSource.value?.resources) {
      activeSource.value.resources = replaceResource(
        activeSource.value.resources,
        refreshed,
      );
    }
  } catch {
    // 同 answer：保留占位卡片，等待用户下次重新提问。
  }
}

function openSource(source: RagSearchHit): void {
  if (!source.sourceUrl) return;
  window.open(source.sourceUrl, '_blank', 'noopener,noreferrer');
}

function openSourceDetail(source: RagSearchHit, index: number): void {
  activeSource.value = source;
  activeSourceIndex.value = index;
  sourceDialogOpen.value = true;
}

function openCitations(sources: RagSearchHit[]): void {
  citationSources.value = sources;
  citationDrawerOpen.value = true;
}

async function copyAnswer(item: KnowledgeAnswer): Promise<void> {
  const text = item.response?.answer;
  if (!text) return;
  try {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        await copyWithFallback(text);
      }
    } else {
      await copyWithFallback(text);
    }
    copyState.value = item.id;
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copyState.value = '';
      copyTimer = 0;
    }, 1800);
  } catch {
    ElMessage.error('复制失败，请手动选择答案');
  }
}

async function copyWithFallback(text: string): Promise<void> {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '-9999px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, area.value.length);
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('复制失败');
}
</script>

<template>
  <div class="page">
    <PageHeader
      title="知识问答"
      subtitle="基于内部知识生成回答，并展示可追溯的引用来源。"
    >
      <template #actions>
        <el-button :disabled="!answers.length || busy" @click="newConversation">
          新对话
        </el-button>
      </template>
    </PageHeader>

    <div class="knowledge">
      <aside class="settings" aria-label="问答模式">
        <section class="settings__section">
          <span class="settings__label">生成方式</span>
          <div class="mode-group" role="group" aria-label="生成方式">
            <button
              v-for="item in MODE_OPTIONS"
              :key="item.value"
              type="button"
              class="mode-choice"
              :class="{ on: mode === item.value }"
              :aria-pressed="mode === item.value"
              @click="switchMode(item.value)"
            >
              {{ item.label }}
            </button>
          </div>
          <h2>{{ currentMode.title }}</h2>
          <p>{{ currentMode.description }}</p>
        </section>

        <section v-if="mode === 'MODEL'" class="settings__section">
          <label class="settings__label" for="knowledge-model">回答模型</label>
          <el-select
            id="knowledge-model"
            v-model="modelRef"
            filterable
            :loading="modelOptionsQuery.isLoading.value"
            placeholder="选择模型"
            style="width: 100%"
          >
            <el-option
              v-for="item in modelOptions"
              :key="item.modelKey"
              :label="`${item.displayName} · ${item.modelName || item.modelKey}`"
              :value="item.modelKey"
            />
          </el-select>
          <p v-if="modelOptionsQuery.error.value" class="settings__error" role="alert">
            模型列表加载失败，请稍后重试。
          </p>
          <p
            v-else-if="!modelOptionsQuery.isLoading.value && !modelOptions.length"
            class="settings__hint"
          >
            暂无可用于标准回答的模型，请先在模型页启用并发布模型。
          </p>
          <p v-else class="settings__hint">
            标准回答不会自动选择默认模型，每次评测都需要明确指定回答模型。
          </p>
        </section>

        <section v-if="mode === 'AGENT'" class="settings__section">
          <label class="settings__label" for="knowledge-agent">执行智能体</label>
          <el-select
            id="knowledge-agent"
            v-model="agentId"
            filterable
            :loading="agentOptionsQuery.isLoading.value"
            placeholder="选择智能体"
            style="width: 100%"
          >
            <el-option
              v-for="item in agentOptions"
              :key="item.agentName"
              :label="`${item.displayName || item.agentName} · ${item.agentType}`"
              :value="item.agentName"
            />
          </el-select>
          <p v-if="agentOptionsQuery.error.value" class="settings__error" role="alert">
            智能体列表加载失败，请稍后重试。
          </p>
          <p
            v-else-if="!agentOptionsQuery.isLoading.value && !agentOptions.length"
            class="settings__hint"
          >
            暂无可用于问答的智能体，请先完成智能体配置。
          </p>
          <p v-else class="settings__hint">
            连续提问时会保留当前智能体的会话上下文，切换智能体后自动开始新的会话。
          </p>
        </section>

        <section class="history" aria-label="历史会话">
          <header class="history__hd">
            <b>{{ currentMode.label }}历史</b>
            <span>{{ sessionList.length }}</span>
          </header>
          <div class="history__list">
            <button
              v-for="session in sessionList"
              :key="session.id"
              type="button"
              class="history-item"
              :class="{ on: session.id === activeSessionIdByMode[activeMode] }"
              :disabled="busy"
              :title="session.title"
              @click="switchSession(session.id)"
            >
              <b>{{ session.title }}</b>
              <span>
                {{ modeLabel(session.mode) }}
                · {{ session.answers.length }} 轮
                · {{ formatRelative(session.updatedAt) }}
              </span>
            </button>
          </div>
        </section>
      </aside>

      <section class="conversation" aria-label="知识库问答">
        <div v-if="!answers.length" class="welcome">
          <div class="welcome__inner">
            <div class="welcome__mark">知识库</div>
            <h1>从可信内部资料中得到答案</h1>
            <p>
              当前使用{{ currentMode.label }}。回答会附带相关知识来源，方便继续核对原文。
            </p>
            <ChatComposer
              v-model="draft"
              size="lg"
              :sending="busy"
              :stopping="stopping"
              :sendable="canAsk"
              @submit="submit"
              @stop="stopAnswer"
            />
            <div class="suggestions">
              <button
                v-for="text in suggestions"
                :key="text"
                type="button"
                :disabled="busy"
                @click="useSuggestion(text)"
              >
                {{ text }}
              </button>
            </div>
          </div>
        </div>

        <template v-else>
          <div ref="scroller" class="results" @scroll.passive="onScroll">
            <div class="thread">
              <article v-for="item in answers" :key="item.id" class="qa">
                <header class="question">
                  <span class="question__mark">问</span>
                  <div>
                    <p>{{ item.query }}</p>
                    <span>{{ modeLabel(item.mode) }}</span>
                  </div>
                </header>

                <div
                  v-if="item.status === 'loading' && !item.streamText && !item.streamResources.length"
                  class="answer-state"
                  role="status"
                >
                  <span class="answer-state__pulse" aria-hidden="true" />
                  <div>
                    <b>正在检索知识并生成回答</b>
                    <p>正在查找相关资料并整理回答，请稍候。</p>
                  </div>
                </div>

                <section
                  v-else-if="item.status === 'loading'"
                  class="answer__main answer__main--streaming"
                  aria-label="正在生成回答"
                >
                  <div class="streaming-status" role="status">
                    <span class="answer-state__pulse" aria-hidden="true" />
                    正在生成回答
                  </div>
                  <ChatMarkdown v-if="item.streamText" :text="item.streamText" />
                  <section
                    v-if="answerResources(item).length"
                    class="resource-gallery"
                    aria-label="知识库图片和视频"
                  >
                    <figure
                      v-for="(resource, index) in answerResources(item)"
                      :key="resource.resourceId"
                      class="resource-card"
                    >
                      <video
                        v-if="resource.modality === 'VIDEO' && resource.previewUrl"
                        :src="resource.previewUrl"
                        :poster="resource.thumbnailUrl || undefined"
                        controls
                        preload="metadata"
                        @error="refreshAnswerResource(item, resource)"
                      />
                      <img
                        v-else-if="resource.previewUrl"
                        :src="resource.previewUrl"
                        :alt="resourceDescription(resource, index)"
                        loading="lazy"
                        @error="refreshAnswerResource(item, resource)"
                      />
                      <div v-else class="resource-card__missing">资源预览暂不可用</div>
                      <figcaption>
                        <b>{{ resource.fileName }}</b>
                        <span>{{ resourceLocation(resource) }}</span>
                      </figcaption>
                    </figure>
                  </section>
                </section>

                <div v-else-if="item.status === 'error'" class="answer-state answer-state--error">
                  <div>
                    <b>本次问答失败</b>
                    <p role="alert">{{ item.error }}</p>
                  </div>
                  <el-button :icon="RefreshRight" @click="retryAnswer(item)">重试</el-button>
                </div>

                <div v-else-if="item.status === 'cancelled'" class="answer-state answer-state--cancelled">
                  <div>
                    <b>已停止生成</b>
                    <p>本次回答未完成，可以根据需要重新发起。</p>
                  </div>
                  <el-button :icon="RefreshRight" @click="retryAnswer(item)">重新生成</el-button>
                </div>

                <template v-else-if="item.response">
                  <section class="answer__main" aria-label="回答">
                    <div
                      v-if="!item.response.sources.length"
                      class="no-hit"
                      role="status"
                    >
                      <AppBadge variant="off">未命中</AppBadge>
                      <p>当前用户可访问的知识库中没有检索到相关资料，回答仅说明资料不足。</p>
                    </div>
                    <ChatMarkdown :text="item.response.answer" />
                    <section
                      v-if="answerResources(item).length"
                      class="resource-gallery"
                      aria-label="知识库图片和视频"
                    >
                      <figure
                        v-for="(resource, index) in answerResources(item)"
                        :key="resource.resourceId"
                        class="resource-card"
                      >
                        <video
                          v-if="resource.modality === 'VIDEO' && resource.previewUrl"
                          :src="resource.previewUrl"
                          :poster="resource.thumbnailUrl || undefined"
                          controls
                          preload="metadata"
                          @error="refreshAnswerResource(item, resource)"
                        />
                        <img
                          v-else-if="resource.previewUrl"
                          :src="resource.previewUrl"
                          :alt="resourceDescription(resource, index)"
                          loading="lazy"
                          @error="refreshAnswerResource(item, resource)"
                        />
                        <div v-else class="resource-card__missing">资源预览暂不可用</div>
                        <figcaption>
                          <b>{{ resource.fileName }}</b>
                          <span>{{ resourceLocation(resource) }}</span>
                        </figcaption>
                      </figure>
                    </section>
                    <div class="answer__tools">
                      <button type="button" @click="copyAnswer(item)">
                        <el-icon :size="13">
                          <Check v-if="copyState === item.id" />
                          <CopyDocument v-else />
                        </el-icon>
                        {{ copyState === item.id ? '已复制' : '复制回答' }}
                      </button>
                    </div>
                  </section>

                  <footer class="evidence">
                    <span class="evidence__mode">
                      {{ modeLabel(item.response.mode) }}
                    </span>
                    <span>用时 {{ (item.response.elapsedMs / 1000).toFixed(1) }} 秒</span>
                    <button
                      v-if="item.response.sources.length"
                      class="citation-trigger"
                      type="button"
                      @click="openCitations(item.response.sources)"
                    >
                      引用来源
                      <span>{{ item.response.sources.length }}</span>
                      <el-icon :size="13" aria-hidden="true"><ArrowRight /></el-icon>
                    </button>
                    <span v-else>暂无引用</span>
                  </footer>
                </template>
              </article>
            </div>
          </div>

          <footer class="composer">
            <ChatComposer
              v-model="draft"
              :sending="busy"
              :stopping="stopping"
              :sendable="canAsk"
              @submit="submit"
              @stop="stopAnswer"
            />
          </footer>
        </template>
      </section>
    </div>

    <el-drawer
      v-model="citationDrawerOpen"
      direction="rtl"
      size="min(420px, 92vw)"
      title="引用来源"
    >
      <div class="citation-drawer">
        <p class="citation-drawer__count">共 {{ citationSources.length }} 条</p>
        <div class="source-list">
          <button
            v-for="(source, index) in citationSources"
            :key="source.chunkId"
            class="source-row"
            type="button"
            :aria-label="`查看引用 ${index + 1}：${sourceName(source)}`"
            @click="openSourceDetail(source, index)"
          >
            <span class="source-row__index">[{{ index + 1 }}]</span>
            <span class="source-row__main">
              <strong>{{ sourceName(source) }}</strong>
              <span>
                {{ sourceChannelLabel(source.channel) }}
                <template v-if="source.resources?.length">
                  · {{ source.resources.length }} 项图文/视频资源
                </template>
              </span>
            </span>
            <el-icon :size="13" aria-hidden="true"><ArrowRight /></el-icon>
          </button>
        </div>
      </div>
    </el-drawer>

    <el-dialog
      v-model="sourceDialogOpen"
      width="min(720px, calc(100vw - 32px))"
      title="引用详情"
      destroy-on-close
    >
      <template v-if="activeSource">
        <header class="source-dialog__hd">
          <span class="source-dialog__index">引用 {{ activeSourceIndex + 1 }}</span>
          <AppBadge :variant="activeSource.channel === 'wiki' ? 'harness' : 'managed'">
            {{ sourceChannelLabel(activeSource.channel) }}
          </AppBadge>
        </header>
        <h2 class="source-dialog__title">{{ sourceName(activeSource) }}</h2>
        <div class="source-dialog__body">{{ activeSource.content }}</div>
        <section
          v-if="activeSource.resources?.length"
          class="resource-gallery resource-gallery--dialog"
          aria-label="该引用包含的图片和视频"
        >
          <figure
            v-for="(resource, index) in activeSource.resources"
            :key="resource.resourceId"
            class="resource-card"
          >
            <video
              v-if="resource.modality === 'VIDEO' && resource.previewUrl"
              :src="resource.previewUrl"
              :poster="resource.thumbnailUrl || undefined"
              controls
              preload="metadata"
              @error="refreshSourceResource(resource)"
            />
            <img
              v-else-if="resource.previewUrl"
              :src="resource.previewUrl"
              :alt="resourceDescription(resource, index)"
              loading="lazy"
              @error="refreshSourceResource(resource)"
            />
            <div v-else class="resource-card__missing">资源预览暂不可用</div>
            <figcaption>
              <b>{{ resource.fileName }}</b>
              <span>{{ resourceLocation(resource) }}</span>
            </figcaption>
          </figure>
        </section>
      </template>
      <template #footer>
        <el-button @click="sourceDialogOpen = false">关闭</el-button>
        <el-button
          v-if="activeSource?.sourceUrl"
          type="primary"
          @click="activeSource && openSource(activeSource)"
        >
          打开原文
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  gap: 0;
  height: 100%;
  min-height: 0;
  padding: var(--s5) var(--s6) var(--s6);
  background: var(--bg);
}
.knowledge {
  display: flex;
  flex: 1;
  gap: var(--s4);
  min-height: 0;
}

/* ---------- 问答设置 ---------- */
.settings {
  display: flex;
  flex: 0 0 258px;
  flex-direction: column;
  gap: var(--s4);
  min-height: 0;
  padding: var(--s5);
  overflow-y: auto;
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel);
  box-shadow: var(--sh-card);
}
.settings__section {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
}
.settings__label {
  color: var(--t3);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.mode-group {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  width: 100%;
  padding: 4px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.mode-choice {
  min-width: 0;
  min-height: 40px;
  padding: 7px 5px;
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font: 600 13px/1.4 var(--sans);
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease),
    color var(--dur) var(--ease);
}
.mode-choice:hover {
  color: var(--t1);
}
.mode-choice.on {
  border-color: var(--pri-line);
  background: var(--panel);
  color: var(--pri-ink);
}
.settings h2 {
  margin: 4px 0 0;
  font-size: 15px;
}
.settings p {
  margin: 0;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.7;
}
.settings__hint {
  color: var(--t3);
}
.settings__error {
  color: var(--red) !important;
}
.history {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
  min-height: 0;
  margin-top: auto;
  padding-top: var(--s4);
  border-top: 1px solid var(--bd-soft);
}
.history__hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 2px;
}
.history__hd b {
  color: var(--t2);
  font-size: 12px;
  font-weight: 600;
}
.history__hd span {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--panel-tint);
  color: var(--t3);
  font: 11px var(--mono);
}
.history__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 300px;
  overflow-y: auto;
  padding-right: 2px;
}
.history-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  min-width: 0;
  padding: 9px 10px;
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: var(--r-md);
  background: transparent;
  color: var(--t2);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease),
    color var(--dur) var(--ease);
}
.history-item:hover:not(:disabled) {
  border-color: var(--bd);
  background: var(--panel-soft);
  color: var(--t1);
}
.history-item.on {
  border-color: var(--pri-line);
  background: var(--pri-soft);
  color: var(--pri-ink);
}
.history-item:disabled {
  cursor: default;
  opacity: 0.65;
}
.history-item b {
  width: 100%;
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.55;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.history-item span {
  width: 100%;
  overflow: hidden;
  color: var(--t3);
  font-size: 10.5px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* ---------- 问答主区 ---------- */
.conversation {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel);
  box-shadow: var(--sh-card);
}
.welcome {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--s6);
}
.welcome__inner {
  width: 100%;
  max-width: 800px;
  margin: auto;
}
.welcome__mark {
  width: fit-content;
  margin: 0 auto var(--s4);
  padding: 5px 10px;
  border: 1px solid var(--pri-line);
  border-radius: 999px;
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}
.welcome h1 {
  margin: 0;
  text-align: center;
  font-size: 25px;
  letter-spacing: -0.025em;
}
.welcome__inner > p {
  max-width: 620px;
  margin: 9px auto var(--s5);
  color: var(--t3);
  text-align: center;
  line-height: 1.7;
}
.suggestions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s3);
  margin-top: var(--s5);
}
.suggestions button {
  min-height: 48px;
  padding: 10px 14px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel);
  color: var(--t1);
  font: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.suggestions button:hover:not(:disabled) {
  border-color: var(--pri-line);
  background: var(--panel-soft);
}
.results {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--s5) var(--s6);
}
.thread {
  display: flex;
  flex-direction: column;
  gap: var(--s5);
  max-width: 1040px;
  margin: 0 auto;
}
.qa {
  overflow: hidden;
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel);
}
.question {
  display: flex;
  gap: var(--s3);
  padding: var(--s4) var(--s5);
  border-bottom: 1px solid var(--bd-soft);
  background: var(--panel-soft);
}
.question__mark {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border-radius: var(--r-sm);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 12px;
  font-weight: 700;
}
.question p {
  margin: 0;
  color: var(--t1);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.question span {
  display: block;
  margin-top: 3px;
  color: var(--t3);
  font-size: 11.5px;
  line-height: 1.5;
}
.answer-state {
  display: flex;
  align-items: center;
  gap: var(--s3);
  min-height: 118px;
  padding: var(--s5);
}
.answer-state__pulse {
  flex: 0 0 auto;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--dot-run);
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--dot-run) 14%, transparent);
  animation: rag-pulse 1.4s ease-in-out infinite;
}
.answer-state b {
  color: var(--t1);
  font-size: 13.5px;
}
.answer-state p {
  margin: 4px 0 0;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.6;
}
.answer-state--error {
  justify-content: space-between;
  min-height: 96px;
}
.answer-state--error p {
  color: var(--red);
}
.answer-state--cancelled {
  justify-content: space-between;
  min-height: 96px;
}
.answer__main {
  min-width: 0;
  padding: var(--s5);
}
.answer__main--streaming {
  min-height: 110px;
}
.streaming-status {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: var(--s3);
  color: var(--t3);
  font-size: 12.5px;
}
.streaming-status .answer-state__pulse {
  width: 8px;
  height: 8px;
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--dot-run) 14%, transparent);
}
.resource-gallery {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--s3);
  margin-top: var(--s4);
}
.resource-gallery--dialog {
  margin-top: var(--s4);
}
.resource-card {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.resource-card img,
.resource-card video {
  display: block;
  width: 100%;
  max-height: 360px;
  background: var(--panel);
  object-fit: contain;
}
.resource-card__missing {
  display: grid;
  min-height: 140px;
  place-items: center;
  padding: var(--s4);
  color: var(--t3);
  font-size: 12.5px;
  text-align: center;
}
.resource-card figcaption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s2);
  padding: 8px 10px;
  border-top: 1px solid var(--bd-soft);
}
.resource-card figcaption b {
  min-width: 0;
  overflow: hidden;
  color: var(--t2);
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.resource-card figcaption span {
  flex: 0 0 auto;
  color: var(--t3);
  font-size: 11.5px;
}
.no-hit {
  display: flex;
  align-items: flex-start;
  gap: var(--s2);
  padding: 10px 12px;
  margin-bottom: var(--s3);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.no-hit p {
  margin: 0;
  color: var(--t2);
  font-size: 12.5px;
  line-height: 1.65;
}
.answer__tools {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--s4);
  padding-top: var(--s3);
  border-top: 1px solid var(--bd-soft);
}
.answer__tools button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t3);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.answer__tools button:hover {
  background: var(--panel-tint);
  color: var(--pri-ink);
}
.citation-drawer {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
.citation-drawer__count {
  margin: 0 0 var(--s3);
  color: var(--t3);
  font-size: 12px;
  flex: 0 0 auto;
}
.source-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--s2);
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
  scrollbar-gutter: stable;
}
.source-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--s2);
  width: 100%;
  min-height: 56px;
  padding: 8px 10px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel);
  color: var(--t1);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease);
}
.source-row:hover {
  border-color: var(--pri-line);
  background: var(--panel-tint);
}
.source-row:focus-visible {
  outline: 2px solid var(--pri);
  outline-offset: 1px;
}
.source-row__index {
  color: var(--pri-ink);
  font: 600 12px var(--mono);
}
.source-row__main {
  display: block;
  min-width: 0;
}
.source-row__main strong {
  display: -webkit-box;
  overflow: hidden;
  color: var(--t1);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.source-row__main span {
  display: block;
  margin-top: 2px;
  color: var(--t3);
  font-size: 11px;
}
.source-row > :deep(.el-icon) {
  color: var(--t3);
}
.source-dialog__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.source-dialog__index {
  color: var(--pri-ink);
  font-size: 12px;
  font-weight: 600;
}
.source-dialog__title {
  margin: var(--s3) 0 0;
  font-size: 17px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.source-dialog__body {
  max-height: min(56vh, 520px);
  margin: 0;
  margin-top: var(--s4);
  padding: var(--s4);
  overflow: hidden;
  overflow-y: auto;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
  color: var(--t2);
  font-size: 13.5px;
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.evidence {
  display: flex;
  align-items: center;
  gap: var(--s2);
  flex-wrap: wrap;
  padding: 10px var(--s5);
  border-top: 1px solid var(--bd-soft);
  color: var(--t3);
  font-size: 11.5px;
}
.evidence__mode {
  padding: 1px 6px;
  border-radius: var(--r-xs);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-weight: 600;
}
.citation-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 32px;
  padding: 0 8px;
  margin-left: auto;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel);
  color: var(--t2);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease),
    color var(--dur) var(--ease);
}
.citation-trigger:hover {
  border-color: var(--pri-line);
  background: var(--pri-soft);
  color: var(--pri-ink);
}
.citation-trigger > span {
  min-width: 18px;
  padding: 0 5px;
  border-radius: var(--r-xs);
  background: var(--pri-soft);
  color: var(--pri-ink);
  line-height: 18px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.composer {
  flex: 0 0 auto;
  padding: 0 var(--s6) var(--s5);
}
@keyframes rag-pulse {
  50% {
    opacity: 0.45;
    transform: scale(0.86);
  }
}
@media (prefers-reduced-motion: reduce) {
  .answer-state__pulse {
    animation: none;
  }
}
@media (max-width: 1100px) {
  .settings {
    flex-basis: 230px;
  }
}
@media (max-width: 860px) {
  .page {
    padding: var(--s4);
  }
  .knowledge {
    flex-direction: column;
    overflow-y: auto;
  }
  .settings {
    flex: 0 0 auto;
    width: 100%;
    overflow: visible;
  }
  .conversation {
    flex: 1 0 620px;
    min-height: 620px;
  }
  .welcome {
    padding: var(--s4);
  }
  .suggestions {
    grid-template-columns: minmax(0, 1fr);
  }
  .results {
    padding: var(--s4);
  }
  .composer {
    padding: 0 var(--s4) var(--s4);
  }
  .citation-trigger {
    min-height: 44px;
  }
}
</style>
