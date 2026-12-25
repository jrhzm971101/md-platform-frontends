<script setup lang="ts">
/*
 * 对话 —— 直接在页面上用一下某个 agent。
 *
 * 这一页是「用」，不是「管」：没有筛选条、没有指标卡、没有表格。
 * 布局走路由的 meta.flush（见 app/router.ts）：外层内容区去掉内边距并把滚动权交给本页，
 * 否则输入框会被外层容器的滚动与底部内边距一起推出屏幕。
 *
 * 两个形态：
 * - 还没说过话 —— 整块居中，输入框放大，下面给几张建议卡片把空白填上（对齐方舟体验页的排法）；
 * - 说过话之后 —— 消息区占满中部并自己滚，输入框贴到底部。
 *   「贴底」是聊天界面的既定心智：输入框跟着最后一条消息跑，视线不用来回找。
 *
 * agent 从路由参数拿（/chat/:agentId），所以每个 agent 都有一个独立的地址 ——
 * 能刷新、能收藏、能贴给别人，而会话内容按 agent 分开存（见 features/chat/useChat.ts）。
 */
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { ArrowDown, Check, CopyDocument, Lock } from '@element-plus/icons-vue';
import { queryKeys } from '@/lib/queryKeys';
import { formatBytes, formatDateTime } from '@/lib/format';
import { queryString } from '@/lib/links';
import { isToolApprover } from '@/lib/auth';
import { userFacingErrorMessage } from '@/lib/userFacingError';
import { downloadChatArtifact, fetchChatAgents } from '@/features/chat/api';
import { hasPersistedActiveRun, useChat } from '@/features/chat/useChat';
import { subscribeToolApprovalResolved } from '@/features/chat/approvalSync';
import { claimConfirmation, releaseConfirmation } from '@/features/chat/confirmationClaims';
import { fetchTraceRuns } from '@/features/traces/api';
import { fetchSessions } from '@/api/sessions';
import type {
  ChatAttachment,
  ChatAttachmentType,
  ChatArtifact,
  ChatTurn,
  ToolConfirmationDecision,
} from '@/features/chat/model';
import ChatComposer from '@/components/ChatComposer.vue';
import ChatMarkdown from '@/components/ChatMarkdown.vue';
import ChatSessionList from '@/components/ChatSessionList.vue';
import TurnChangesEntry from '@/components/workspace/TurnChangesEntry.vue';

const route = useRoute();
const router = useRouter();

const { data: agents, error: agentsError } = useQuery({
  queryKey: queryKeys.chatAgents,
  queryFn: fetchChatAgents,
});

/*
 * 选中的 agent 以路由参数为准，而不是组件里的一个 ref。
 * 这样「每个 agent 一个会话页面」就是地址栏里的事实；组件里再存一份 ref
 * 就会出现「地址栏写着 A、页面显示 B」的中间态。
 */
const agentId = computed(() => {
  const raw = route.params.agentId;
  return typeof raw === 'string' ? raw : '';
});
const agentList = computed(() => agents.value ?? []);

/*
 * 直接从「对话」入口进入 /chat（没有指定 agent）时，先看最近一次执行属于哪个 agent，
 * 优先进入它；查不到最近执行时才回落到第一个 agent。这样不会默认落在一个空白对话页。
 */
const latestRunQuery = useQuery({
  queryKey: ['chat', 'latest-run'],
  queryFn: () => fetchTraceRuns({ page: 1, size: 1 }),
  enabled: () => !agentId.value,
  retry: false,
});

const {
  turns, sessionId, userId, sending, loadingHistory, loadingEarlier, hasMoreHistory,
  error: chatError, lastTurn,
  pendingConfirmation, externalApprovalPending,
  send, confirm, approveAsAdministrator, stop, reset, openSession, restoreActiveRun, loadEarlier,
  refreshPendingConfirmation, applyExternalApproval,
} = useChat(() => agentId.value, {
  harness: () => agentList.value.some(
    (item) => item.name === agentId.value && item.type.toUpperCase() === 'HARNESS',
  ),
});

const draft = ref('');
const pendingAttachments = ref<ChatAttachment[]>([]);
const preparingAttachments = ref(false);
const attachmentError = ref('');
const artifactBusy = ref<Record<string, boolean>>({});
const artifactError = ref<Record<string, string>>({});
const artifactUiVersion = ref(0);
/** 每个 agent 只在进入页面时自动打开最近一次会话一次；点「新对话」后不再抢回旧会话。 */
const autoOpenedAgents = new Set<string>();
const scroller = ref<HTMLElement | null>(null);
const copyFeedback = ref<{ id: string; ok: boolean } | null>(null);
let copyFeedbackTimer = 0;
const nowTick = ref(Date.now());
let nowTickTimer = 0;

/*
 * 管理员审批后服务端会在后台恢复执行。原对话页的确认 SSE 已经在 WAITING 收口，
 * 这里在等待确认 / 后台恢复期间持续检查新增的 run：一旦管理员批准，弹窗立刻收起，
 * 页面回到正常对话；同浏览器还会收到审批中心发出的即时事件，不要求用户手动刷新。
 */
const APPROVAL_POLL_MS = 1_500;
const chatActive = ref(true);
let approvalPollTimer = 0;
let approvalPollInFlight = false;
let stopApprovalSubscription: (() => void) | null = null;

/*
 * 有没有"已经进到一个会话里"。
 *
 * 不只看 turns.length：点开一条历史会话时，会话键先到位、内容后到（中间还要等一次请求）。
 * 只看条数的话，那段时间页面会退回"首屏居中"的形态，等历史回来了再跳回对话形态 ——
 * 一次点击看起来像跳了两下。带上 sessionId 之后，点下去就立刻是对话形态。
 */
const hasThread = computed(() => turns.value.length > 0 || Boolean(sessionId.value));
const userTurns = computed(() => turns.value.filter((turn) => turn.role === 'user'));
const activeRailTurnId = ref('');
const hoveredRailTurnId = ref('');
const hoveredRailTurn = computed(() =>
  userTurns.value.find((turn) => turn.id === hoveredRailTurnId.value) ?? null,
);

const canSend = computed(() =>
  (Boolean(draft.value.trim()) || pendingAttachments.value.length > 0)
    && !sending.value
    && !preparingAttachments.value
    && !loadingHistory.value
    && !pendingConfirmation.value
    && Boolean(agentId.value),
);

const MAX_ATTACHMENTS = 8;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 30 * 1024 * 1024;
const DOCUMENT_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'txt', 'md', 'csv', 'json', 'yaml', 'yml',
]);
const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  yaml: 'text/yaml',
  yml: 'text/yaml',
};

function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

function attachmentType(file: File, mimeType: string): ChatAttachmentType | null {
  if (mimeType.startsWith('image/')) return 'IMAGE';
  return DOCUMENT_EXTENSIONS.has(fileExtension(file.name)) ? 'DOCUMENT' : null;
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

async function addFiles(files: File[]): Promise<void> {
  if (sending.value || preparingAttachments.value) return;
  attachmentError.value = '';
  preparingAttachments.value = true;
  try {
    for (const file of files) {
      if (pendingAttachments.value.length >= MAX_ATTACHMENTS) {
        attachmentError.value = `最多添加 ${MAX_ATTACHMENTS} 个附件`;
        break;
      }
      const mimeType = file.type
        || MIME_BY_EXTENSION[fileExtension(file.name)]
        || '';
      const type = attachmentType(file, mimeType);
      if (!type) {
        attachmentError.value = `不支持的文件类型：${file.name}`;
        continue;
      }
      const limit = type === 'IMAGE' ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES;
      if (file.size > limit) {
        attachmentError.value = `${file.name} 超过 ${limit / 1024 / 1024}MB`;
        continue;
      }
      const currentTotal = pendingAttachments.value.reduce(
        (sum, item) => sum + item.sizeBytes,
        0,
      );
      if (currentTotal + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
        attachmentError.value = '附件总大小不能超过 30MB';
        break;
      }
      pendingAttachments.value.push({
        id: crypto.randomUUID?.() ?? `att-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        type,
        name: file.name,
        mimeType,
        sizeBytes: file.size,
        data: await readFileBase64(file),
      });
    }
  } catch (error) {
    attachmentError.value = userFacingErrorMessage(error);
  } finally {
    preparingAttachments.value = false;
  }
}

function removeAttachment(id: string): void {
  pendingAttachments.value = pendingAttachments.value.filter((item) => item.id !== id);
  attachmentError.value = '';
}

function attachmentHref(attachment: ChatAttachment): string {
  if (attachment.url) return attachment.url;
  if (attachment.data) return `data:${attachment.mimeType};base64,${attachment.data}`;
  return '';
}

async function saveArtifact(artifact: ChatArtifact): Promise<void> {
  if (artifactBusy.value[artifact.artifactId]) return;
  artifactBusy.value[artifact.artifactId] = true;
  artifactError.value[artifact.artifactId] = '';
  artifactUiVersion.value += 1;
  try {
    await downloadChatArtifact(artifact);
  } catch (cause) {
    artifactError.value[artifact.artifactId] =
      userFacingErrorMessage(cause);
  } finally {
    artifactBusy.value[artifact.artifactId] = false;
    artifactUiVersion.value += 1;
  }
}

function artifactBadge(artifact: ChatArtifact): string {
  const dot = artifact.fileName.lastIndexOf('.');
  return dot < 0 ? 'FILE' : artifact.fileName.slice(dot + 1).toUpperCase().slice(0, 4);
}

function artifactStatus(artifact: ChatArtifact): string {
  if (artifact.status === 'EXPIRED') return '已过期';
  if (artifact.status === 'DELETED') return '已删除';
  return formatBytes(artifact.sizeBytes);
}

watch(agentId, () => {
  pendingAttachments.value = [];
  preparingAttachments.value = false;
  attachmentError.value = '';
});
const stopping = computed(() => lastTurn.value?.status === 'stopping');

type ConfirmationChoice = 'allow' | 'allow_tool' | 'deny';
const confirmationChoices = ref<Record<string, ConfirmationChoice | undefined>>({});
const confirmationPromptHidden = ref(false);

const confirmationAllDecided = computed(() =>
  Boolean(pendingConfirmation.value)
    && pendingConfirmation.value!.tools.every(
      (tool) => typeof confirmationChoices.value[tool.toolCallId] === 'string',
    ),
);
const confirmationNeedsAdmin = computed(
  () => pendingConfirmation.value?.approvalMode === 'ADMIN',
);
const confirmationCanDecide = computed(
  () => Boolean(pendingConfirmation.value)
    && (!confirmationNeedsAdmin.value || isToolApprover()),
);
const confirmationDialogVisible = computed(
  () => Boolean(pendingConfirmation.value) && !confirmationPromptHidden.value,
);

watch(pendingConfirmation, (confirmation) => {
  if (confirmation) confirmationPromptHidden.value = false;
});

/*
 * 告诉全局确认壳层：当前激活的对话页已经用本地弹窗接管了这张工单，避免同一张确认
 * 同时弹两层。切页/失活后立即释放，全局壳层就会在任意页面继续把这张确认弹出来。
 */
let claimedConfirmationId = '';
watch(
  [pendingConfirmation, chatActive],
  ([confirmation, active]) => {
    const next = active && confirmation ? confirmation.confirmationId : '';
    if (claimedConfirmationId && claimedConfirmationId !== next) {
      releaseConfirmation(claimedConfirmationId);
    }
    claimedConfirmationId = next;
    if (next) claimConfirmation(next);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  if (claimedConfirmationId) releaseConfirmation(claimedConfirmationId);
});

function decideAll(choice: ConfirmationChoice): void {
  const confirmation = pendingConfirmation.value;
  if (!confirmation) return;
  confirmationChoices.value = Object.fromEntries(
    confirmation.tools.map((tool) => [tool.toolCallId, choice]),
  );
}

async function submitConfirmation(): Promise<void> {
  const confirmation = pendingConfirmation.value;
  if (!confirmation || !confirmationCanDecide.value || !confirmationAllDecided.value) return;
  const decisions: ToolConfirmationDecision[] = confirmation.tools.map((tool) => ({
    toolCallId: tool.toolCallId,
    approved: confirmationChoices.value[tool.toolCallId] !== 'deny',
    applyToolRule: confirmationChoices.value[tool.toolCallId] === 'allow_tool',
  }));
  if (confirmationNeedsAdmin.value) {
    try {
      await approveAsAdministrator(decisions);
      confirmationPromptHidden.value = true;
    } catch {
      // 失败原因已写入当前会话的错误区，确认弹窗保留以便修改或重试。
    }
    return;
  }
  await confirm(decisions);
}

async function denyAllAndSubmit(): Promise<void> {
  decideAll('deny');
  await submitConfirmation();
}

/*
 * 进了一个会话、但里面一条消息也没有。
 *
 * 两种情况会走到这里，页面的说法是同一条：这个会话没留下可回放的上下文
 * （记忆被清过，或者这个 agent 根本没开状态存储）——两种都不影响"接着聊"。
 */
const historyEmpty = computed(() =>
  hasThread.value && !turns.value.length && !loadingHistory.value,
);

/**
 * 当前 agent 的展示名。
 *
 * <p>回落成 agentId 而不是空串：路由参数是用户能看见、也能手改的东西，
 * 列表还没回来时至少要让这句提示读得通，而不是变成"当前对话由  应答"。
 */
const agentLabel = computed(
  () => agentList.value.find((item) => item.name === agentId.value)?.displayName ?? agentId.value,
);

const RESOURCE_TYPE_LABELS: Record<string, string> = {
  AGENT: '智能体',
  SKILL: '技能',
  PROMPT: 'Prompt',
  MODEL: '模型',
  WORKFLOW: '工作流',
  TOOL: '工具',
  TOOL_GROUP: '工具组',
  MCP: 'MCP',
  MIDDLEWARE: '中间件',
  CHANNEL: '渠道',
  ENVIRONMENT: '环境',
  SCHEDULE: '定时任务',
};

function permissionResourceType(turn: ChatTurn): string {
  return (turn.failure?.resourceType ?? 'AGENT').toUpperCase();
}

function permissionResourceName(turn: ChatTurn): string {
  const key = turn.failure?.resourceKey;
  if (permissionResourceType(turn) === 'AGENT' && (!key || key === agentId.value)) {
    return agentLabel.value || key || '当前智能体';
  }
  return key || '当前资源';
}

function permissionTitle(turn: ChatTurn): string {
  return permissionResourceType(turn) === 'AGENT'
    ? '暂时无法使用该智能体'
    : '暂时没有访问权限';
}

function permissionDescription(turn: ChatTurn): string {
  const type = permissionResourceType(turn);
  const name = permissionResourceName(turn);
  const typeLabel = RESOURCE_TYPE_LABELS[type] ?? '资源';
  if (type === 'AGENT') {
    return `当前账号未开通「${name}」的访问权限。请联系管理员为账号分配该智能体权限，或切换到其他智能体后再试。`;
  }
  return `当前账号没有访问「${name}」的${typeLabel}权限。请联系管理员开通后再试。`;
}

function permissionReference(turn: ChatTurn): string {
  const key = turn.failure?.resourceKey;
  if (!key || key === permissionResourceName(turn)) return '';
  return key;
}

/*
 * 裸 /chat 的默认落点：先等 agent 列表与最近一条执行都回来，优先选择最近执行过的 agent；
 * 没有历史执行或该 agent 已不可见时，才回落到第一个 agent。不能先抢选第一个，
 * 否则页面会先进入一个空会话，等最近执行结果回来后又跳走。
 */
watch(
  [
    agentList,
    () => latestRunQuery.isLoading.value,
    () => latestRunQuery.data.value,
    () => route.name === 'chat',
  ],
  ([list, loading, page, onChatRoute]) => {
    // ChatPage 会被 KeepAlive 保留：跳到链路详情等其它路由后 route.params.agentId 会变成 undefined，
    // 若此时列表/查询缓存更新而这里不判断当前路由，就会把用户强行 replace 回 /chat/:agentId。
    if (!onChatRoute || agentId.value || loading || !list.length) return;
    const latest = page?.items?.[0];
    const recent = latest ? list.find((item) => item.name === latest.agentId) : undefined;
    if (recent) {
      void router.replace({ name: 'chat', params: { agentId: recent.name } });
      return;
    }
    selectAgent(list[0].name);
  },
  { immediate: true },
);

/* agent 列表没拉回来的错误单独显示：它和「这次调用失败」不是一回事。 */
const loadError = computed(() =>
  agentsError.value ? String(agentsError.value.message ?? agentsError.value) : '',
);

/*
 * 首屏建议。只放「对任何 agent 都成立」的问题：
 * 这一页从列表里只取名字与类型（见 features/chat/api.ts 的 fetchChatAgents），
 * 拿不到每个 agent 的示例问法，
 * 写死业务问题（比如「把昨天的日志拉出来」）换个 agent 就是无效提问。
 */
const suggestions = [
  { title: '介绍一下你自己' },
  { title: '你能调用哪些工具？' },
  { title: '你的能力边界是什么？' },
  { title: '给我一个使用示例' },
];

function selectAgent(name: string): void {
  // replace 而不是 push：切换 agent 是「换内容」而不是「前进一页」，
  // 用 push 的话点几次下拉，浏览器的后退键要按很多下才离得开这一页。
  void router.replace({ name: 'chat', params: { agentId: name } });
}

/*
 * 新会话的键由后端在首帧回执（见 useChat 的 run 帧处理）。拿到它就意味着库里
 * 多了一条会话记录 —— 不刷新的话，用户刚聊完的那条要等下次进页面才会出现在左栏，
 * 看起来像"聊了但没记住"。
 *
 * 只失效列表那一族，不动详情：会话详情是另一个页面的缓存，跟这里没有关系。
 */
const queryClient = useQueryClient();
const sessionRunning = computed(() => sending.value || externalApprovalPending.value);
watch([sessionId, sessionRunning], ([value]) => {
  if (value) void queryClient.invalidateQueries({ queryKey: queryKeys.sessionsList });
});

/*
 * 是否跟随到底部。
 *
 * 用户往上翻历史时必须停下来 —— 否则每个 delta 都把他拽回底部，
 * 「看历史」会变成「和页面抢滚动条」。留 80px 余量：贴底时浏览器取整后的
 * scrollTop 常常差 1~2px，阈值太小会让跟随忽开忽关。
 */
const stickToBottom = ref(true);
const showJumpToBottom = computed(() => hasThread.value && !stickToBottom.value);
const STICK_THRESHOLD = 80;
let scrollFollowFrame = 0;

function onStreamScroll(): void {
  const el = scroller.value;
  if (!el) return;
  stickToBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD;
  syncActiveRailTurn();
}

/** 让左侧定位条上的当前横杆跟着滚动位置走；未附着到可视区时退回最后一轮。 */
function syncActiveRailTurn(): void {
  const list = userTurns.value;
  if (list.length === 0) {
    activeRailTurnId.value = '';
    return;
  }
  const el = scroller.value;
  if (!el || el.clientHeight <= 0) {
    activeRailTurnId.value = list[list.length - 1].id;
    return;
  }
  const anchor = el.getBoundingClientRect().top + el.clientHeight * 0.4;
  let active = list[0].id;
  for (const turn of list) {
    const node = document.getElementById(`msg-${turn.id}`);
    if (!node) continue;
    if (node.getBoundingClientRect().top <= anchor) active = turn.id;
    else break;
  }
  activeRailTurnId.value = active;
}

watch(pendingConfirmation, (value) => {
  if (!value) {
    confirmationChoices.value = {};
    return;
  }
  confirmationChoices.value = Object.fromEntries(
    value.tools.map((tool) => [tool.toolCallId, undefined]),
  );
  stickToBottom.value = true;
  void nextTick(followBottom);
});

/** 用户主动发送或点击回到底部：意图明确，直接恢复跟随。 */
function followBottom(smooth = false): void {
  stickToBottom.value = true;
  activeRailTurnId.value = userTurns.value[userTurns.value.length - 1]?.id ?? '';
  const el = scroller.value;
  if (!el) return;
  const top = el.scrollHeight;
  const reduceMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (smooth && !reduceMotion && typeof el.scrollTo === 'function') {
    el.scrollTo({ top, behavior: 'smooth' });
  } else {
    el.scrollTop = top;
  }
}

/*
 * 流式文本已经按固定节奏合并，滚动跟随也保持在较低的刷新频率，
 * 避免每一项都读取 scrollHeight 触发整页排版。
 */
function scheduleFollowBottom(): void {
  if (scrollFollowFrame || typeof window.requestAnimationFrame !== 'function') return;
  scrollFollowFrame = window.requestAnimationFrame(() => {
    scrollFollowFrame = 0;
    if (!stickToBottom.value) return;
    const el = scroller.value;
    if (!el) return;
    const overflow = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (overflow > 0) el.scrollTop += overflow;
    syncActiveRailTurn();
  });
}

/*
 * 跟随滚动。监听的是「最后一条的长度」而不是 turns.length：
 * 增量文字是在同一条消息上长出来的，只看条数的话页面会停在原地不动。
 * 首屏形态下 scroller 还不存在，scheduleFollowBottom 自己会跳过。
 */
watch(
  () => [
    turns.value.length,
    lastTurn.value?.text.length ?? 0,
    // thinking 也要跟着看：思考区默认展开，它长高的时候页面得跟着往下让，
    // 不看这一项就会出现「思考在涨、视线停在原地」
    lastTurn.value?.thinking.length ?? 0,
    lastTurn.value?.activity ?? '',
    lastTurn.value?.executionSteps?.length ?? 0,
    lastTurn.value?.executionSteps?.at(-1)?.details.length ?? 0,
    lastTurn.value?.executionSteps?.at(-1)?.activity ?? '',
  ] as const,
  () => {
    void nextTick(scheduleFollowBottom);
  },
);

/* 换 agent 时重新开始跟随：上一段对话滚动到哪里，和这一段无关。 */
watch(agentId, () => {
  stickToBottom.value = true;
  // 两个 agent 的消息条数/长度可能刚好相同，长度 watcher 不一定会触发，这里补一次。
  void nextTick(scheduleFollowBottom);
});

watch([sessionId, loadingHistory], ([session, loading], [previousSession, previousLoading]) => {
  if (session === previousSession && !(previousLoading && !loading)) return;
  stickToBottom.value = true;
  void nextTick(() => {
    followBottom();
    scheduleFollowBottom();
    syncActiveRailTurn();
  });
});

function jumpToLatest(): void {
  followBottom(true);
}

async function loadEarlierMessages(): Promise<void> {
  const el = scroller.value;
  const previousHeight = el?.scrollHeight ?? 0;
  const previousTop = el?.scrollTop ?? 0;
  stickToBottom.value = false;
  await loadEarlier();
  await nextTick();
  if (el && !stickToBottom.value) {
    el.scrollTop = Math.max(0, el.scrollHeight - previousHeight + previousTop);
  }
}

async function pollApprovalState(): Promise<void> {
  if (approvalPollInFlight) return;
  approvalPollInFlight = true;
  try {
    const state = await refreshPendingConfirmation();
    if (state !== 'pending') syncApprovalPolling();
  } finally {
    approvalPollInFlight = false;
  }
}

function syncApprovalPolling(): void {
  const needed = chatActive.value && Boolean(pendingConfirmation.value || externalApprovalPending.value);
  if (!needed) {
    if (approvalPollTimer) {
      window.clearInterval(approvalPollTimer);
      approvalPollTimer = 0;
    }
    return;
  }
  if (approvalPollTimer) return;
  void pollApprovalState();
  approvalPollTimer = window.setInterval(() => {
    void pollApprovalState();
  }, APPROVAL_POLL_MS);
}

watch(
  [pendingConfirmation, externalApprovalPending, chatActive],
  () => syncApprovalPolling(),
  { immediate: true },
);

function refreshConversationFromServer(): void {
  if (sending.value || pendingConfirmation.value || externalApprovalPending.value) return;
  if (!userId.value || !sessionId.value) return;
  void openSession(userId.value, sessionId.value);
}

onMounted(() => {
  stopApprovalSubscription = subscribeToolApprovalResolved((event) => {
    if (applyExternalApproval(event)) syncApprovalPolling();
  });
  window.addEventListener('md-console:refresh', refreshConversationFromServer);
  // 无论 URL 是否带会话查询参数都尝试接管：URL 指向该会话时会由
  // openHistoricalSession 二次确认，普通刷新则直接按 sessionStorage 恢复。
  void restoreActiveRun();
  nowTickTimer = window.setInterval(() => {
    if (chatActive.value) nowTick.value = Date.now();
  }, 1000);
});

onActivated(() => {
  chatActive.value = true;
  syncApprovalPolling();
});

onDeactivated(() => {
  chatActive.value = false;
  syncApprovalPolling();
});

onBeforeUnmount(() => {
  if (nowTickTimer) {
    window.clearInterval(nowTickTimer);
    nowTickTimer = 0;
  }
  if (approvalPollTimer) {
    window.clearInterval(approvalPollTimer);
    approvalPollTimer = 0;
  }
  stopApprovalSubscription?.();
  stopApprovalSubscription = null;
  window.removeEventListener('md-console:refresh', refreshConversationFromServer);
  if (scrollFollowFrame) {
    window.cancelAnimationFrame(scrollFollowFrame);
    scrollFollowFrame = 0;
  }
  if (copyFeedbackTimer) {
    window.clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = 0;
  }
});

async function submit(): Promise<void> {
  if (!canSend.value) return;
  const content = draft.value.trim();
  const attachments = [...pendingAttachments.value];
  // 先清空再 await：发送过程中接着打字不会被后面的赋值覆盖
  draft.value = '';
  pendingAttachments.value = [];
  attachmentError.value = '';
  followBottom();
  await send(content, attachments);
}

/** 点建议卡片 = 直接发出去，少一步「复制到输入框再按回车」。 */
async function useSuggestion(text: string): Promise<void> {
  if (!agentId.value || sending.value) return;
  const attachments = [...pendingAttachments.value];
  draft.value = '';
  pendingAttachments.value = [];
  attachmentError.value = '';
  followBottom();
  await send(text, attachments);
}

/** 写入剪贴板：优先用 Clipboard API，非安全上下文回退到隐藏 textarea。 */
async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // 权限被拒或浏览器不支持时继续走兼容路径。
    }
  }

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

async function copyTurn(turn: ChatTurn): Promise<void> {
  if (!turn.text) return;
  try {
    await writeClipboard(turn.text);
    copyFeedback.value = { id: turn.id, ok: true };
  } catch {
    copyFeedback.value = { id: turn.id, ok: false };
  }
  if (copyFeedbackTimer) window.clearTimeout(copyFeedbackTimer);
  copyFeedbackTimer = window.setTimeout(() => {
    copyFeedback.value = null;
    copyFeedbackTimer = 0;
  }, 1800);
}

function copyState(turn: ChatTurn): 'ok' | 'err' | '' {
  const feedback = copyFeedback.value;
  if (feedback?.id !== turn.id) return '';
  return feedback.ok ? 'ok' : 'err';
}

function copyLabel(turn: ChatTurn): string {
  const state = copyState(turn);
  if (state === 'ok') return '已复制';
  if (state === 'err') return '复制失败';
  return '复制';
}

function newConversation(): void {
  if (agentId.value) autoOpenedAgents.add(agentId.value);
  reset();
  draft.value = '';
  stickToBottom.value = true;
}

/**
 * 打开一条历史会话。
 *
 * 单独包一层而不是直接把 openSession 交给左栏：换会话后要重新开始跟随，
 * 否则上一条会话里"用户翻到了中间"的状态会带过来，新内容到达时不贴底。
 */
async function openHistoricalSession(targetUserId: string, targetSessionId: string): Promise<void> {
  stickToBottom.value = true;
  await openSession(targetUserId, targetSessionId);
  // 历史回放只包含已经归档的消息；若这条会话仍有后台 run，必须继续接管 SSE，
  // 否则刷新后会只剩用户提问，看不到正在执行的 Agent 过程。
  await restoreActiveRun({ userId: targetUserId, sessionId: targetSessionId });
  await nextTick();
  followBottom();
  scheduleFollowBottom();
}
/*
 * 从审批中心点「返回原对话」时会带上 userId / sessionId。打开对应会话后立即
 * 清掉查询参数，避免之后切换 agent 时旧会话参数再次触发打开。
 */
const targetConversationUser = computed(() => queryString(route.query, 'userId'));
const targetConversationSession = computed(() => queryString(route.query, 'sessionId'));
watch(
  [agentId, targetConversationUser, targetConversationSession],
  async ([agent, targetUser, targetSession]) => {
    if (!agent || !targetUser || !targetSession) return;
    const nextQuery = { ...route.query };
    delete nextQuery.userId;
    delete nextQuery.sessionId;
    void router.replace({ query: nextQuery });
    await openHistoricalSession(targetUser, targetSession);
  },
  { immediate: true },
);

/*
 * 进入某个 agent 的 /chat/:agentId 时，如果 URL 没有指定会话、也没有待接管的运行中 run，
 * 默认打开该 agent 最近一次会话，而不是停在空白新对话。查不到任何历史会话时保持新对话形态。
 */
const latestSessionQuery = useQuery({
  queryKey: computed(() => ['chat', 'latest-session', agentId.value]),
  queryFn: () => fetchSessions({
    agentId: agentId.value,
    source: '',
    from: null,
    to: null,
    keyword: '',
    hasState: null,
    hasSnapshot: true,
    limit: 1,
    offset: 0,
  }),
  enabled: computed(() => Boolean(agentId.value
    && !targetConversationUser.value
    && !targetConversationSession.value)),
  retry: false,
});

watch(
  [
    agentId,
    () => latestSessionQuery.isLoading.value,
    () => latestSessionQuery.data.value,
    sessionId,
    loadingHistory,
  ],
  async ([agent, loadingLatest, page, currentSession, loading]) => {
    if (!agent || loadingLatest || loading || currentSession) return;
    if (targetConversationUser.value && targetConversationSession.value) return;
    if (autoOpenedAgents.has(agent) || hasPersistedActiveRun(agent)) return;
    if (page === undefined) return;
    autoOpenedAgents.add(agent);
    const recent = page?.items?.[0];
    if (recent?.userId && recent.sessionId) {
      stickToBottom.value = true;
      await openHistoricalSession(recent.userId, recent.sessionId);
      await nextTick();
      followBottom();
      scheduleFollowBottom();
    }
  },
  { immediate: true },
);

function processExpanded(turn: ChatTurn): boolean {
  return Boolean(turn.thinkingOpen || turn.processOpen);
}

/**
 * 思考与执行过程共用一个折叠区。用户展开后看全部旁注，收起时只剩低亮度摘要入口。
 */
function toggleProcess(turn: ChatTurn): void {
  const next = !processExpanded(turn);
  turn.thinkingTouched = true;
  turn.thinkingOpen = next;
  turn.processOpen = next;
}

function hasProcess(turn: ChatTurn): boolean {
  if (turn.harness) return false;
  return turn.role === 'assistant' && Boolean(
    turn.thinking
    || turn.processNotes?.length
    || turn.activity
    || (!turn.finalized && turn.text)
    || idleHint(turn),
  );
}

function processLabel(turn: ChatTurn): string {
  const steps = turn.processNotes?.length ?? 0;
  if (turn.thinking && steps > 0) return `思考与执行过程 · ${steps} 步`;
  if (turn.thinking) return '思考过程';
  if (steps > 0) return `执行过程 · ${steps} 步`;
  return '处理过程';
}

function isHarnessTurn(turn: ChatTurn): boolean {
  return turn.role === 'assistant' && Boolean(turn.harness);
}

const EXECUTION_DETAIL_STATUS: Record<
  'running' | 'success' | 'error' | 'cancelled',
  string
> = {
  running: '执行中',
  success: '完成',
  error: '失败',
  cancelled: '已取消',
};

function hasHarnessExecution(turn: ChatTurn): boolean {
  return isHarnessTurn(turn) && Boolean(
    turn.executionSteps?.length || turn.finalized,
  );
}

function executionDurationMs(turn: ChatTurn): number {
  if (typeof turn.executionElapsedMs === 'number') return Math.max(0, turn.executionElapsedMs);
  if (typeof turn.executionStartedAtMs === 'number') {
    return Math.max(0, nowTick.value - turn.executionStartedAtMs);
  }
  return 0;
}

function firstThinkingPreview(turn: ChatTurn): string {
  const compact = turn.thinking
    .replace(/```[\s\S]*?```/g, ' [代码片段] ')
    .replace(/[*`~>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!compact) return '';
  return compact.length > 120 ? `${compact.slice(0, 120)}…` : compact;
}

function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}秒`;
  const minutes = Math.floor(seconds / 60);
  const remain = seconds % 60;
  return remain > 0 ? `${minutes}分钟${remain}秒` : `${minutes}分钟`;
}

function toggleExecution(turn: ChatTurn): void {
  turn.executionOpen = !turn.executionOpen;
}

function toggleExecutionStep(step: NonNullable<ChatTurn['executionSteps']>[number]): void {
  step.open = !step.open;
}

/**
 * 活动提示那一行显示什么。
 *
 * 后端给了动作（「正在调用 xxx」）就显示它；什么都没有时兜一句「思考中…」——
 * 空白气泡看起来像卡住了，而实际上模型正在想。
 * 条件里带上 `!turn.thinking`：思考内容已经在页面上滚了，不必再说一遍同样的话。
 */
function idleHint(turn: ChatTurn): string {
  if (turn.activity) return turn.activity;
  if (turn.status === 'awaiting') return '等待工具调用确认';
  if (turn.status === 'stopping') return '正在停止…';
  if (turn.status === 'streaming' && turn.text && !turn.finalized) {
    return '正在整理最终回答…';
  }
  if (turn.status === 'streaming' && !turn.text && !turn.thinking) return '思考中…';
  return '';
}

/** 临时模型文字只作为进度线索露三行以内；正式答案仍由 ChatMarkdown 完整展示。 */
function draftPreview(value: string): string {
  const compact = value
    .replace(/```[\s\S]*?```/g, ' [代码步骤] ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' [图片] ')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/^[\s>*#`~-]+/gm, '')
    .replace(/[*`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return compact.length > 260 ? `${compact.slice(0, 260)}…` : compact;
}

/** 执行链路入口优先指向审批后的继续执行 run，能直接看到批准之后发生了什么。 */
function executionRunId(turn: ChatTurn): string {
  return turn.continuationRunId || turn.runId;
}

function railPrompt(turn: ChatTurn): string {
  const text = turn.text.replace(/\s+/g, ' ').trim();
  return text || '图片或附件消息';
}

function scrollTurnIntoView(turnId: string): void {
  stickToBottom.value = false;
  activeRailTurnId.value = turnId;
  // 先用本页 scroller 内的节点，测试或嵌入态下也能稳定定位；再兜底全局 id。
  const target = scroller.value?.querySelector<HTMLElement>(`[id="msg-${turnId}"]`)
    ?? document.getElementById(`msg-${turnId}`);
  if (!target) return;
  const reduceMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
}
</script>

<template>
  <div class="chat">
    <div class="chat__main">
      <!--
        左栏：这个 agent 的最近会话。点一条 = 接着那条会话继续（会话键与生效用户一起换）。
        它自己取数（/api/sessions 按 agentId 聚合），所以这一页只负责把当前会话的
        两个标识传下去用于高亮 —— 把取数写在这里会让这一页同时管"取数"与"渲染"两件事。
      -->
      <ChatSessionList
        :agent-id="agentId"
        :active-user-id="userId"
        :active-session-id="sessionId"
        :active-running="sessionRunning"
        @select="openHistoricalSession"
      />

      <div class="pane">
      <!-- 工具行：选 agent + 会话标识 + 新对话 -->
      <header class="bar">
        <!--
          选 agent 的按钮在等待回答时也不禁用：会话是按 agent 分开的，
          切到另一个 agent 就是进另一个会话，不该被上一个 agent 的进度拦住。
        -->
        <el-select
          class="bar__pick"
          :model-value="agentId"
          placeholder="选择 agent"
          filterable
          @change="selectAgent"
        >
          <!-- label 用展示名（选中后输入框里显示的就是它），value 仍然是运行时键 -->
          <el-option
            v-for="item in agentList"
            :key="item.name"
            :label="item.displayName"
            :value="item.name"
          >
            <span class="opt">
              <span class="opt__name">{{ item.displayName }}</span>
              <span class="opt__kind mono">{{ item.name }} · {{ item.type.toLowerCase() }}</span>
            </span>
          </el-option>
        </el-select>

        <div class="bar__right">
          <!--
            用户标识与会话键都直接露出来：它们是排查「上下文为什么没接上」
            和「这次产物写到哪个目录」时唯一有用的两条线索。后端回执之前不占位。
          -->
          <span v-if="userId" class="bar__meta">{{ userId }}</span>
          <span v-if="sessionId" class="bar__meta">{{ sessionId }}</span>
          <el-button
            :disabled="!hasThread || sending || Boolean(pendingConfirmation)"
            @click="newConversation"
          >新对话</el-button>
        </div>
      </header>

      <!-- 形态一：还没说过话 —— 整块居中 -->
      <div v-if="!hasThread" class="intro">
        <div class="intro__inner">
          <h2 class="intro__t">欢迎使用 Agent 平台</h2>
          <p class="intro__h">
            {{ agentId ? `当前对话由 ${agentLabel} 应答` : '正在加载 agent 列表…' }}
          </p>

          <ChatComposer
            v-model="draft"
            size="lg"
            :sending="sending"
            :stopping="stopping"
            :sendable="canSend"
            :attachments="pendingAttachments"
            :preparing="preparingAttachments"
            @add-files="addFiles"
            @remove-attachment="removeAttachment"
            @submit="submit"
            @stop="stop"
          />
          <p v-if="attachmentError" class="foot__err">{{ attachmentError }}</p>

          <div class="tips">
            <button
              v-for="tip in suggestions"
              :key="tip.title"
              class="tip"
              type="button"
              :disabled="!agentId || sending"
              @click="useSuggestion(tip.title)"
            >
              <span class="tip__t">{{ tip.title }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 形态二：说过话之后 —— 中部消息、底部输入 -->
      <template v-else>
        <div class="stream-wrap">
          <div ref="scroller" class="stream" @scroll.passive="onStreamScroll">
            <div class="thread" :class="{ 'thread--empty': turns.length === 0 }">
            <!--
              进了一个会话、但里面没有可回放的消息（见 historyEmpty 的注释）。
              加载中单独一句，因为"正在读"和"读出来是空的"对用户的含义完全不同。
            -->
            <p v-if="loadingHistory" class="hist">正在读取这条会话的上下文…</p>
            <p v-else-if="historyEmpty" class="hist">这条会话暂无历史消息。</p>
            <div
              v-if="!loadingHistory && loadingEarlier"
              class="history-more history-more--loading"
              role="status"
            >
              正在加载更早消息…
            </div>
            <button
              v-else-if="!loadingHistory && hasMoreHistory"
              type="button"
              class="history-more"
              @click="loadEarlierMessages"
            >
              加载更早消息
            </button>
            <div
              v-for="(turn, index) in turns"
              :id="`msg-${turn.id}`"
              :key="turn.id"
              v-memo="[
                turn.text,
                turn.thinking,
                turn.thinkingOpen,
                turn.activity,
                turn.finalized,
                turn.processNotes,
                turn.processOpen,
                turn.harness,
                turn.executionSteps,
                turn.executionOpen,
                turn.executionElapsedMs,
                turn.executionStartedAtMs,
                turn.status,
                turn.error,
                turn.notice,
                turn.runId,
                turn.continuationRunId,
                turn.confirmation,
                turn.artifacts,
                turn.attachments,
                copyFeedback,
                artifactBusy,
                artifactError,
                artifactUiVersion,
                turns.length,
                nowTick,
              ]"
              class="msg"
              :class="turn.role"
            >
              <div class="msg__wrap">
                <div class="bub">
                <!-- 发送后先给即时反馈；首个正文/工具步骤到达后自动隐藏。 -->
                <div
                  v-if="isHarnessTurn(turn)
                    && turn.status === 'streaming'
                    && !turn.finalized
                    && !turn.text
                    && !turn.executionSteps?.length"
                  class="agent-working"
                  role="status"
                >
                  <span class="agent-working__head">
                    <span class="agent-working__spinner" aria-hidden="true" />
                    <span>思考中…</span>
                  </span>
                  <span v-if="firstThinkingPreview(turn)" class="agent-working__preview">
                    {{ firstThinkingPreview(turn) }}
                  </span>
                </div>
                <!--
                  思考、工具摘要、子 Agent 关键节点和临时模型文字统一收进同一个低亮度过程区。
                  运行时头部只显示当前动作；final 到达后整体自动收起，正文只保留最终交付。
                -->
                <div v-if="hasProcess(turn)" class="process">
                  <button
                    type="button"
                    class="process__hd"
                    :aria-expanded="processExpanded(turn)"
                    @click="toggleProcess(turn)"
                  >
                    <span class="think__caret" :class="{ 'work__caret--open': processExpanded(turn) }" />
                    <span>{{ processLabel(turn) }}</span>
                    <span v-if="idleHint(turn)" class="process__live">
                      <span class="bub__dot" />{{ idleHint(turn) }}
                    </span>
                  </button>
                  <div v-show="processExpanded(turn)" class="process__body">
                    <p v-if="turn.thinking && !turn.harness" class="process__thinking">
                      {{ turn.thinking }}
                    </p>
                    <ol v-if="turn.processNotes?.length" class="work__notes">
                      <li v-for="(note, noteIndex) in turn.processNotes" :key="`${noteIndex}-${note}`">
                        {{ note }}
                      </li>
                    </ol>
                    <p v-if="!turn.finalized && turn.text" class="work__draft">
                      {{ draftPreview(turn.text) }}
                    </p>
                  </div>
                  <p
                    v-if="!turn.finalized && turn.text && !processExpanded(turn)"
                    class="work__draft process__draft-peek"
                  >
                    {{ draftPreview(turn.text) }}
                  </p>
                </div>

                <div v-if="hasHarnessExecution(turn)" class="execution">
                  <button
                    v-if="turn.finalized"
                    type="button"
                    class="execution__duration"
                    :aria-expanded="Boolean(turn.executionOpen)"
                    @click="toggleExecution(turn)"
                  >
                    <span class="think__caret" :class="{ 'work__caret--open': turn.executionOpen }" />
                    <span>用时 {{ formatDuration(executionDurationMs(turn)) }}</span>
                    <span v-if="turn.executionSteps?.length" class="execution__count">
                      · {{ turn.executionSteps.length }} 步
                    </span>
                  </button>
                  <div v-else class="execution__live">
                    <span class="bub__dot" />
                    <span>执行中 · {{ formatDuration(executionDurationMs(turn)) }}</span>
                  </div>

                  <div
                    v-show="!turn.finalized || turn.executionOpen"
                    class="execution__steps"
                  >
                    <section
                      v-for="(step, stepIndex) in turn.executionSteps"
                      :key="step.id"
                      class="execution-step"
                      :class="`execution-step--${step.status}`"
                    >
                      <div class="execution-step__row">
                        <span class="execution-step__index">{{ stepIndex + 1 }}.</span>
                        <div class="execution-step__main">
                          <div class="execution-step__title">
                            <strong>{{ step.title }}</strong>
                            <span v-if="step.status === 'error'" class="execution-step__badge">
                              失败
                            </span>
                          </div>
                          <p v-if="step.activity" class="execution-step__activity">
                            {{ step.activity }}
                          </p>
                          <button
                            v-if="step.details.length || (step.operationCount ?? 0) > 0"
                            type="button"
                            class="execution-step__toggle"
                            :aria-expanded="step.open"
                            @click="toggleExecutionStep(step)"
                          >
                            <span
                              class="think__caret"
                              :class="{ 'work__caret--open': step.open }"
                            />
                            关键进展 · {{ step.operationCount ?? step.details.length }} 项
                          </button>
                        </div>
                      </div>
                      <ol v-show="step.open" class="execution-details">
                        <li
                          v-for="detail in step.details"
                          :key="detail.id"
                          class="execution-detail"
                          :class="`execution-detail--${detail.status}`"
                        >
                          <span class="execution-detail__dot" />
                          <span class="execution-detail__summary">{{ detail.summary }}</span>
                          <span class="execution-detail__state">
                            {{ EXECUTION_DETAIL_STATUS[detail.status] }}
                          </span>
                        </li>
                        <li
                          v-if="(step.operationCount ?? step.details.length) > step.details.length"
                          class="execution-detail execution-detail--muted"
                        >
                          <span class="execution-detail__dot" />
                          <span class="execution-detail__summary">
                            其余 {{ (step.operationCount ?? step.details.length) - step.details.length }} 项常规操作已折叠，完整记录见执行链路
                          </span>
                        </li>
                      </ol>
                    </section>

                  </div>
                </div>

                <div v-if="turn.attachments?.length" class="bub__attachments">
                  <template v-for="attachment in turn.attachments" :key="attachment.id">
                    <a
                      v-if="attachment.type === 'IMAGE'"
                      class="bub__image"
                      :class="{ 'bub__attachment--missing': !attachmentHref(attachment) }"
                      :href="attachmentHref(attachment) || undefined"
                      target="_blank"
                      rel="noopener"
                    >
                      <img
                        v-if="attachmentHref(attachment)"
                        :src="attachmentHref(attachment)"
                        :alt="attachment.name"
                      />
                      <span>{{ attachment.name }}</span>
                    </a>
                    <a
                      v-else
                      class="bub__document"
                      :class="{ 'bub__attachment--missing': !attachmentHref(attachment) }"
                      :href="attachmentHref(attachment) || undefined"
                      :download="attachment.name"
                    >
                      <span class="bub__document-badge">DOC</span>
                      <span>{{ attachment.name }}</span>
                    </a>
                  </template>
                </div>

                <!--
                  只有 OnAgent 的 final 才进入正式答案区并完整渲染 Markdown。
                  用户消息保持纯文本：他打什么就该看到什么。
                -->
                <ChatMarkdown
                  v-if="turn.text && turn.role === 'assistant' && (turn.finalized || turn.harness)"
                  class="bub__md--final"
                  :text="turn.text"
                  :streaming="!turn.finalized"
                  :defer="index < turns.length - 8"
                />
                <p v-else-if="turn.text && turn.role === 'user'" class="bub__text">{{ turn.text }}</p>

                <div v-if="turn.artifacts?.length" class="artifact-list" aria-label="生成的文件">
                  <div
                    v-for="artifact in turn.artifacts"
                    :key="artifact.artifactId"
                    class="artifact-card"
                    :class="{ 'artifact-card--inactive': artifact.status !== 'READY' }"
                  >
                    <span class="artifact-card__badge">{{ artifactBadge(artifact) }}</span>
                    <span class="artifact-card__body">
                      <strong :title="artifact.fileName">{{ artifact.fileName }}</strong>
                      <small>{{ artifactStatus(artifact) }}</small>
                      <small v-if="artifactError[artifact.artifactId]" class="artifact-card__error">
                        {{ artifactError[artifact.artifactId] }}
                      </small>
                    </span>
                    <button
                      type="button"
                      class="artifact-card__action"
                      :disabled="artifact.status !== 'READY' || artifactBusy[artifact.artifactId]"
                      @click="saveArtifact(artifact)"
                    >
                      {{
                        artifactBusy[artifact.artifactId]
                          ? '下载中…'
                          : artifact.status === 'READY' ? '下载' : '不可下载'
                      }}
                    </button>
                  </div>
                </div>

                <TurnChangesEntry
                  v-if="isHarnessTurn(turn) && executionRunId(turn) && sessionId && userId"
                  :agent-name="agentId"
                  :user-id="userId"
                  :session-id="sessionId"
                  :run-id="executionRunId(turn)"
                  :enabled="Boolean(turn.finalized)"
                />

                <div
                  v-if="turn.status === 'error' && turn.failure?.kind === 'permission_denied'"
                  class="bub__permission"
                  role="alert"
                >
                  <span class="bub__permission-icon" aria-hidden="true">
                    <el-icon><Lock /></el-icon>
                  </span>
                  <div class="bub__permission-body">
                    <strong class="bub__permission-title">{{ permissionTitle(turn) }}</strong>
                    <p class="bub__permission-text">{{ permissionDescription(turn) }}</p>
                    <p v-if="permissionReference(turn)" class="bub__permission-ref">
                      资源标识：<code>{{ permissionReference(turn) }}</code>
                    </p>
                  </div>
                </div>
                <p v-else-if="turn.status === 'error'" class="bub__err">
                  {{ turn.error || '调用失败' }}
                </p>
                <p v-if="turn.status === 'cancelled'" class="bub__cancelled">已停止</p>
                <!--
                  链路入口：拿到 runId 才出现（见 features/chat/model.ts 的 ChatTurn.runId）。
                  只挂 agent 的回答上 —— run 是 agent 的一次执行，用户消息没有自己的 run。
                  刻意做成一行小字而不是按钮：它是排查用的坐标，不该和正文抢注意力。
                -->
                  <router-link
                    v-if="executionRunId(turn)"
                    class="bub__trace"
                    :to="`/traces/${executionRunId(turn)}`"
                  >
                    执行链路 {{ executionRunId(turn) }}
                  </router-link>
                </div>

                <div
                  v-if="turn.text && (turn.role === 'user' || turn.finalized)"
                  class="msg__tools"
                >
                  <button
                    type="button"
                    class="msg__copy"
                    :class="{
                      'msg__copy--ok': copyState(turn) === 'ok',
                      'msg__copy--err': copyState(turn) === 'err',
                    }"
                    :title="copyLabel(turn)"
                    aria-label="复制这条消息"
                    @click="copyTurn(turn)"
                  >
                    <el-icon :size="13">
                      <Check v-if="copyState(turn) === 'ok'" />
                      <CopyDocument v-else />
                    </el-icon>
                    <span aria-live="polite">{{ copyLabel(turn) }}</span>
                  </button>
                </div>
              </div>
            </div>
            </div>
          </div>
          <nav
            v-if="userTurns.length"
            class="turn-nav"
            aria-label="对话定位"
            @mouseleave="hoveredRailTurnId = ''"
          >
            <button
              v-for="turn in userTurns"
              :key="turn.id"
              type="button"
              class="turn-rail"
              :class="{ 'turn-rail--active': activeRailTurnId === turn.id }"
              :aria-label="`定位到提问：${railPrompt(turn)}`"
              :aria-current="activeRailTurnId === turn.id ? 'location' : undefined"
              @mouseenter="hoveredRailTurnId = turn.id"
              @focus="hoveredRailTurnId = turn.id"
              @blur="hoveredRailTurnId = ''"
              @click="scrollTurnIntoView(turn.id)"
            >
              <span class="turn-rail__line" aria-hidden="true" />
            </button>
          </nav>
          <div
            v-if="hoveredRailTurn"
            class="turn-rail__tip"
            role="tooltip"
          >
            {{ railPrompt(hoveredRailTurn) }}
          </div>
          <button
            v-if="showJumpToBottom"
            type="button"
            class="jump-latest"
            aria-label="回到最新消息"
            title="回到最新消息"
            @click="jumpToLatest"
          >
            <el-icon aria-hidden="true"><ArrowDown /></el-icon>
          </button>
        </div>

        <footer class="foot">
          <div class="composer">
            <ChatComposer
              v-model="draft"
              :sending="sending"
              :stopping="stopping"
              :sendable="canSend"
              :attachments="pendingAttachments"
              :preparing="preparingAttachments"
              @add-files="addFiles"
              @remove-attachment="removeAttachment"
              @submit="submit"
              @stop="stop"
            />
          </div>
          <p v-if="attachmentError || loadError || chatError" class="foot__err">
            {{ attachmentError || loadError || chatError }}
          </p>
        </footer>
      </template>
      </div>
    </div>

    <el-dialog
      :model-value="confirmationDialogVisible"
      title="工具调用需要确认"
      width="min(720px, calc(100vw - 32px))"
      :show-close="false"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      align-center
    >
      <template v-if="pendingConfirmation">
        <p class="confirm-intro">
          <template v-if="confirmationCanDecide">
            <template v-if="confirmationNeedsAdmin">
              当前账号具备审批权限，可以直接处理以下管理员工单。提交后保持在当前对话，系统会在后台执行并自动接回结果。
            </template>
            <template v-else>
              Agent 请求执行以下工具。请逐项选择“允许”或“拒绝”，参数由服务端保存，页面修改不会生效。
            </template>
          </template>
          <template v-else>
            以下工具调用需要管理员审批。请求已进入“工具审批”列表，管理员处理后会自动回到当前对话并展示执行链路。
          </template>
        </p>
        <div class="confirm-meta">
          <span class="mono">{{ pendingConfirmation.confirmationId }}</span>
          <span>有效期至 {{ formatDateTime(pendingConfirmation.expiresAtMs) }}</span>
        </div>
        <div v-if="!confirmationCanDecide" class="confirm-admin-required" role="status">
          <b>需要管理员审批</b>
          <span>当前用户不能自行允许或拒绝本次工具调用。</span>
        </div>
        <div class="confirm-tools">
          <section
            v-for="tool in pendingConfirmation.tools"
            :key="tool.toolCallId"
            class="confirm-tool"
          >
            <header class="confirm-tool__hd">
              <div>
                <b class="mono">{{ tool.name }}</b>
                <span class="hint mono">{{ tool.toolCallId }}</span>
              </div>
              <div
                v-if="confirmationCanDecide"
                class="confirm-choice"
                role="group"
                :aria-label="`${tool.name} 的执行决定`"
              >
                <button
                  type="button"
                  :class="{ on: confirmationChoices[tool.toolCallId] === 'allow' }"
                  :aria-pressed="confirmationChoices[tool.toolCallId] === 'allow'"
                  @click="confirmationChoices[tool.toolCallId] = 'allow'"
                >仅本次</button>
                <button
                  type="button"
                  :class="{ on: confirmationChoices[tool.toolCallId] === 'allow_tool' }"
                  :aria-pressed="confirmationChoices[tool.toolCallId] === 'allow_tool'"
                  @click="confirmationChoices[tool.toolCallId] = 'allow_tool'"
                >始终允许</button>
                <button
                  type="button"
                  class="danger"
                  :class="{ on: confirmationChoices[tool.toolCallId] === 'deny' }"
                  :aria-pressed="confirmationChoices[tool.toolCallId] === 'deny'"
                  @click="confirmationChoices[tool.toolCallId] = 'deny'"
                >拒绝</button>
              </div>
            </header>
            <pre class="confirm-input">{{ JSON.stringify(tool.input, null, 2) }}</pre>
          </section>
        </div>
        <div v-if="confirmationCanDecide" class="confirm-bulk">
          <el-button @click="decideAll('deny')">全部拒绝</el-button>
          <el-button @click="decideAll('allow')">全部允许本次</el-button>
        </div>
        <p v-if="confirmationCanDecide && !confirmationAllDecided" class="confirm-hint" role="status">
          每个工具都需要选择后才能继续。
        </p>
      </template>
      <template #footer>
        <el-button v-if="!confirmationCanDecide" @click="confirmationPromptHidden = true">
          知道了，等待管理员
        </el-button>
        <el-button v-else :disabled="sending" @click="denyAllAndSubmit">
          拒绝并继续
        </el-button>
        <el-button
          v-if="confirmationCanDecide"
          type="primary"
          :loading="sending"
          :disabled="!confirmationAllDecided"
          @click="submitConfirmation"
        >
          {{ confirmationNeedsAdmin ? '提交审批' : '提交决定' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
/*
 * 两栏：左边会话栏（组件自己管宽度，窄窗口下自己收起），右边是对话本体。
 * 整块仍然是"占满外层高度"的一格 —— 外层 .wrap 给了 height:100%，
 * 但 flex 子项不给高度时只会按内容撑，粘底部的输入框就会失效。
 */
.chat {
  display: flex;
  flex-direction: column;
  gap: var(--s3);
  height: 100%;
  min-height: 0;
  padding: var(--s5) var(--s6) var(--s6);
  background: var(--bg);
}
.chat__main {
  display: flex;
  flex: 1;
  flex-direction: row;
  gap: var(--s4);
  min-height: 0;
}
/* 对话本体：仍是「工具行 / 消息区 / 输入区」的竖排，只是不再是整页的唯一直系子节点 */
.pane {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  box-shadow: var(--sh-card);
}

/* ---------- 工具行 ---------- */
/*
 * 只有一条下边框：它和内容区同色，靠这条线把「选项」和「对话」分开就够，
 * 不需要再给工具行一个底色（加了会变成第三个层次）。
 */
.bar {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex: 0 0 auto;
  height: 58px;
  padding: 0 var(--s6);
  position: relative;
}
.bar::after {
  content: '';
  position: absolute;
  right: var(--s6);
  bottom: 0;
  left: var(--s6);
  height: 1px;
  border-radius: 999px;
  background: linear-gradient(90deg, transparent, var(--bd) 12%, var(--bd) 88%, transparent);
}
.bar__pick {
  /*
   * 用 flex 基准宽度而不是 width：宽度是「想要」的，窄窗口下要能自己缩，
   * 而 flex 子项的 min-width 默认是 auto —— 不显式给 0，选择框宁可撑破
   * 工具行也不肯缩到内容宽度以下。
   */
  flex: 0 1 280px;
  min-width: 0;
}
.bar__right {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-left: auto;
  min-width: 0;
}
.bar__meta {
  overflow: hidden;
  color: var(--t3);
  font-family: var(--mono);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- 工具确认 ---------- */
.confirm-intro {
  margin: 0 0 var(--s3);
  color: var(--t2);
  font-size: 13.5px;
  line-height: 1.65;
}
.confirm-admin-required {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: var(--s4) 0;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--orange) 38%, var(--bd));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--orange) 8%, var(--panel));
  color: var(--t1);
  line-height: 1.6;
}
.confirm-admin-required span {
  color: var(--t2);
  font-size: 13px;
}
.confirm-meta {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-bottom: var(--s3);
  color: var(--t3);
  font-size: 12px;
}
.confirm-tools {
  display: flex;
  flex-direction: column;
  gap: var(--s3);
  max-height: min(52vh, 520px);
  overflow-y: auto;
}
.confirm-tool {
  padding: 12px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.confirm-tool__hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s3);
}
.confirm-tool__hd > div:first-child {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.confirm-choice {
  display: inline-flex;
  flex: 0 0 auto;
  padding: 2px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel);
}
.confirm-choice button {
  min-width: 58px;
  min-height: 34px;
  padding: 0 12px;
  border: 0;
  border-radius: calc(var(--r-sm) - 1px);
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.confirm-choice button.on {
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-weight: 600;
}
.confirm-choice button.danger.on {
  background: var(--red-bg);
  color: var(--red);
}
.confirm-choice button:focus-visible {
  outline: 2px solid var(--pri-line);
  outline-offset: 1px;
}
.confirm-input {
  max-height: 220px;
  margin: var(--s3) 0 0;
  padding: 10px 12px;
  overflow: auto;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  background: var(--panel-sunken);
  color: var(--t1);
  font: 12px/1.6 var(--mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.confirm-bulk {
  display: flex;
  justify-content: flex-end;
  gap: var(--s2);
  margin-top: var(--s3);
}
.confirm-hint {
  margin: var(--s2) 0 0;
  color: var(--t3);
  font-size: 12.5px;
  text-align: right;
}
/*
 * 下拉项：左边 agent 名，右边类型小字。
 * 用一层 flex 而不是给类型 span 加 float —— 下拉项本身的 display 是
 * Element 的样式决定的（不同版本在 block / flex 之间改过），
 * 靠 float 对齐会在换版本时悄悄失效，而 flex 在两种情况下都对。
 */
.opt {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s3);
}
.opt__name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.opt__kind {
  flex: 0 0 auto;
  color: var(--t3);
  font-size: 12px;
}

/*
 * 回放时的空态与加载态。刻意与消息气泡分开排：它不是"谁说的话"，
 * 而是页面在对"这里为什么是空的"做说明。
 */
.hist {
  max-width: 560px;
  margin: var(--s6) auto;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.7;
  text-align: center;
}

/* ---------- 形态一：首屏 ---------- */
.intro {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow-y: auto;
  padding: var(--s6);
}
/*
 * 用 margin:auto 居中，而不是给 .intro 加 justify-content:center。
 * 后者在内容比容器高时会把顶部溢出到容器外面，而且滚不上去（flex 的经典坑）；
 * auto margin 在空间不够时会自己退回 0，内容从顶部开始排。
 */
.intro__inner {
  width: 100%;
  max-width: 760px;
  margin: auto;
}
.intro__t {
  margin: 0;
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.02em;
  text-align: center;
}
.intro__h {
  margin: var(--s3) 0 var(--s5);
  color: var(--t3);
  font-size: 13.5px;
  text-align: center;
}
.tips {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s3);
  margin-top: var(--s5);
}
.tip {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px 14px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel);
  box-shadow: var(--sh-card);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.tip:hover:not(:disabled) {
  border-color: var(--pri-line);
  background: var(--panel-soft);
}
.tip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.tip__t {
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 550;
}
@media (max-width: 720px) {
  .tips {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* ---------- 形态二：消息 + 贴底输入 ---------- */
.stream-wrap {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
}
.stream {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  /* 跟随逻辑自己按帧维持底部位置，关闭浏览器滚动锚定避免两套修正互相打架。 */
  overflow-anchor: none;
  padding: var(--s6) var(--s6) var(--s5);
}
.thread {
  position: relative;
  max-width: 820px;
  margin: 0 auto;
}
.history-more {
  display: block;
  margin: 0 auto var(--s4);
  padding: 5px 12px;
  color: var(--t2);
  font: inherit;
  font-size: 12.5px;
  line-height: 1.5;
  background: var(--panel-soft);
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  cursor: pointer;
  transition: color var(--dur) var(--ease), border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease);
}
.history-more:hover {
  color: var(--pri-ink);
  background: var(--pri-soft);
  border-color: var(--pri-line);
}
.history-more:focus-visible {
  outline: 2px solid var(--pri-line);
  outline-offset: 2px;
}
.history-more--loading {
  cursor: default;
}
.jump-latest {
  position: absolute;
  right: var(--s5);
  bottom: var(--s4);
  z-index: 4;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  color: var(--t2);
  background: var(--panel);
  border: 1px solid var(--bd-strong);
  border-radius: 999px;
  box-shadow: var(--sh-float);
  cursor: pointer;
  transition: color var(--dur) var(--ease), border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease), transform var(--dur) var(--ease);
}
.jump-latest:hover {
  color: var(--pri-ink);
  background: var(--pri-soft);
  border-color: var(--pri-line);
  transform: translateY(-1px);
}
.jump-latest:active {
  transform: none;
}
.jump-latest:focus-visible {
  outline: 2px solid var(--pri-line);
  outline-offset: 2px;
}
.msg {
  position: relative;
  display: flex;
  margin-bottom: var(--s5);
  /*
   * 长会话的 DOM 很容易到几千个节点。让浏览器跳过视口外消息的布局与绘制，
   * 滚动时只处理眼前这几条；auto 关键字会让浏览器记住每项实际渲染过的高度，
   * 避免离屏项按固定值估算导致滚动条长度反复跳变。
   */
  content-visibility: auto;
  contain-intrinsic-size: auto 120px;
}
.turn-nav {
  position: absolute;
  top: 50%;
  left: 12px;
  z-index: 5;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  max-height: calc(100% - 96px);
  padding: 8px 5px;
  overflow-y: auto;
  border-radius: 999px;
  background: color-mix(in srgb, var(--panel) 84%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--bd-soft) 65%, transparent);
  scrollbar-width: none;
  transform: translateY(-50%);
  backdrop-filter: blur(8px);
}
.turn-nav::-webkit-scrollbar {
  display: none;
}
.turn-rail {
  position: relative;
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 24px;
  height: 14px;
  padding: 0;
  color: var(--bd-strong);
  background: transparent;
  border: 0;
  border-radius: var(--r-xs);
  cursor: pointer;
}
.turn-rail__line {
  display: block;
  width: 10px;
  height: 2px;
  background: currentColor;
  border-radius: 999px;
  transition: width var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.turn-rail:hover,
.turn-rail:focus-visible,
.turn-rail--active {
  color: var(--pri);
}
.turn-rail:hover .turn-rail__line,
.turn-rail:focus-visible .turn-rail__line,
.turn-rail--active .turn-rail__line {
  width: 18px;
}
.turn-rail:focus-visible {
  outline: 2px solid var(--pri-line);
  outline-offset: 2px;
}
.turn-rail__tip {
  position: absolute;
  top: 50%;
  left: 46px;
  z-index: 6;
  width: max-content;
  max-width: min(320px, 58vw);
  padding: 8px 10px;
  transform: translateY(-50%);
  color: var(--t1);
  font-size: 12.5px;
  line-height: 1.6;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
  pointer-events: none;
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  box-shadow: var(--sh-pop);
}
.msg.user {
  justify-content: flex-end;
  content-visibility: visible;
}
.msg.assistant {
  justify-content: flex-start;
  /* 助手消息高度持续增长，不参与离屏高度估算，避免流式输出时滚动条与内容跳动。 */
  content-visibility: visible;
}
/*
 * 气泡与复制按钮一起收进这一层：用户消息的底色只包住正文，
 * 复制按钮排在气泡下方，不会把用户气泡整个撑高。
 */
.msg__wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  max-width: 78%;
  min-width: 0;
}
.msg.user .msg__wrap {
  align-items: flex-end;
}
.msg.assistant .msg__wrap {
  max-width: 100%;
  align-items: stretch;
}
.bub {
  max-width: 100%;
  min-width: 0;
}
/* 用户消息给底块；agent 的回答不加底块，长文本套一层底色会很难读 */
.msg.user .bub {
  padding: 9px 14px;
  border-radius: var(--r-lg);
  background: var(--pri-soft);
  color: var(--t1);
}
.msg.assistant .bub {
  max-width: 100%;
}

/*
 * 复制动作。默认占位但不显示，悬停或键盘进入消息时浮出：
 * 既避免移动鼠标时消息上下跳，也不让每一条消息都多出一行常驻按钮。
 */
.msg__tools {
  display: flex;
  justify-content: flex-start;
  min-height: 22px;
  margin-top: 4px;
  opacity: 0;
  pointer-events: none;
  transform: translateY(-2px);
  transition: opacity var(--dur) var(--ease), transform var(--dur) var(--ease);
}
.msg.user .msg__tools {
  justify-content: flex-end;
}
.msg:hover .msg__tools,
.msg:focus-within .msg__tools {
  opacity: 1;
  pointer-events: auto;
  transform: none;
}
.msg__copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 5px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  font-family: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
  transition: color var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.msg__copy:hover {
  background: var(--panel-tint);
  color: var(--pri-ink);
}
.msg__copy--ok {
  color: var(--grn);
}
.msg__copy--err {
  color: var(--red);
}
/* 触屏没有 hover：按钮常驻，否则用户没有任何方式发现它。 */
@media (hover: none) {
  .msg__tools {
    opacity: 1;
    pointer-events: auto;
    transform: none;
  }
}
.bub__attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}
.bub__image,
.bub__document {
  display: flex;
  align-items: center;
  gap: 7px;
  max-width: 260px;
  padding: 6px 8px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
  color: var(--t1);
  font-size: 12px;
  text-decoration: none;
}
.bub__image {
  flex-wrap: wrap;
}
.bub__image img {
  width: 100%;
  max-height: 180px;
  border-radius: 5px;
  object-fit: contain;
  background: var(--panel-sunken);
}
.bub__image span {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bub__document span:last-child {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bub__document-badge {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  border-radius: 5px;
  background: var(--panel-sunken);
  color: var(--t3);
  font: 9px/1 var(--mono);
}
.bub__attachment--missing {
  cursor: default;
  opacity: 0.62;
}
.artifact-list {
  display: grid;
  gap: 8px;
  margin-top: 12px;
}
.artifact-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: min(100%, 360px);
  padding: 9px 10px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
}
.artifact-card--inactive {
  opacity: 0.68;
}
.artifact-card__badge {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  border-radius: 7px;
  background: var(--panel-sunken);
  color: var(--t2);
  font: 10px/1 var(--mono);
}
.artifact-card__body {
  display: grid;
  flex: 1 1 auto;
  gap: 2px;
  min-width: 0;
}
.artifact-card__body strong {
  overflow: hidden;
  color: var(--t1);
  font-size: 13px;
  font-weight: 550;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.artifact-card__body small {
  color: var(--t3);
  font-size: 11px;
}
.artifact-card__body .artifact-card__error {
  color: var(--red);
}
.artifact-card__action {
  flex: 0 0 auto;
  padding: 5px 10px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-xs);
  background: var(--panel);
  color: var(--t1);
  font-size: 12px;
  cursor: pointer;
}
.artifact-card__action:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.artifact-card__action:disabled {
  cursor: default;
  opacity: 0.55;
}
.bub__text {
  margin: 0;
  font-size: 14px;
  line-height: 1.75;
  /* 用户那条按纯文本保留换行；agent 那条走 Markdown，见下面的 .bub__md */
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/*
 * Markdown 正文。
 *
 * 为什么每条规则都套 :deep()：v-html 生成的节点不带 scoped 的 data-v 属性，
 * 不套 :deep 的选择器一条都命中不了 —— 表现是"标签渲染出来了但没有样式"。
 * 这种半生效最容易被误判成 markdown-it 的问题，所以在源头上写清楚。
 */
.bub__md {
  font-size: 14px;
  line-height: 1.75;
  overflow-wrap: anywhere;
}
.bub__md--final {
  color: var(--t1);
  font-weight: 450;
}
.bub__md--final :deep(strong) {
  font-weight: 680;
}
.bub__md--plain {
  white-space: pre-wrap;
}
.bub__md--deferred {
  display: -webkit-box;
  overflow: hidden;
  color: var(--t3);
  white-space: pre-wrap;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
}
.bub__md :deep(p) {
  margin: 0 0 10px;
}
/* 首尾段落不吃外边距：气泡里多出来的空白会让人以为消息之间错了位 */
.bub__md :deep(p:first-child) {
  margin-top: 0;
}
.bub__md :deep(p:last-child) {
  margin-bottom: 0;
}
.bub__md :deep(h1),
.bub__md :deep(h2),
.bub__md :deep(h3),
.bub__md :deep(h4) {
  margin: 14px 0 8px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.5;
}
.bub__md :deep(h1:first-child),
.bub__md :deep(h2:first-child),
.bub__md :deep(h3:first-child),
.bub__md :deep(h4:first-child) {
  margin-top: 0;
}
.bub__md :deep(ul),
.bub__md :deep(ol) {
  margin: 0 0 10px;
  padding-left: 22px;
}
.bub__md :deep(li) {
  margin: 2px 0;
}
/* 行内代码：给块底色，不加描边（正文里带框的片段看着像输入框） */
.bub__md :deep(code) {
  padding: 1px 5px;
  border-radius: var(--r-xs);
  background: var(--panel-sunken);
  font-family: var(--mono);
  font-size: 12.5px;
}
.bub__md :deep(pre) {
  margin: 0 0 10px;
  padding: 10px 12px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-sunken);
  overflow-x: auto;
}
/*
 * 块级代码要覆盖掉上面的行内样式：否则内边距叠加、底色再叠一层，
 * 内容被挤在角落里，看起来像被截断了。
 */
.bub__md :deep(pre code) {
  padding: 0;
  background: none;
  font-size: 12.5px;
  line-height: 1.6;
}
.bub__md :deep(blockquote) {
  margin: 0 0 10px;
  padding: 2px 0 2px 12px;
  border-left: 3px solid var(--pri-line);
  color: var(--t2);
}
.bub__md :deep(a) {
  color: var(--pri-ink);
  text-decoration: none;
  border-bottom: 1px solid var(--pri-line);
}
.bub__md :deep(a:hover) {
  border-bottom-color: var(--pri-ink);
}
.bub__md :deep(table) {
  margin: 0 0 10px;
  border-collapse: collapse;
  font-size: 13px;
}
.bub__md :deep(th),
.bub__md :deep(td) {
  padding: 5px 10px;
  border: 1px solid var(--bd);
  text-align: left;
}
.bub__md :deep(th) {
  background: var(--panel-soft);
  font-weight: 600;
}
.bub__md :deep(hr) {
  margin: 12px 0;
  border: none;
  border-top: 1px solid var(--bd);
}
.bub__md :deep(img) {
  max-width: 100%;
}

/*
 * 生成中的光标。
 *
 * 挂在「最后一个块级元素」的末尾，而不是加一个独立的 <span>：Markdown 渲染出来的
 * 是一串块级元素，独立 span 永远掉到正文下方另起一行，看起来像另一条消息。
 * 用直接子元素选择器（> :last-child）而不是 :last-child：后者会把最后一个段落里的
 * 行内元素（比如结尾的 <strong>）也选中，于是页面上出现两个光标。
 */
.bub__md--plain.bub__md--streaming::after,
.bub__md--streaming :deep(> :last-child)::after {
  content: '';
  display: inline-block;
  width: 7px;
  height: 14px;
  margin-left: 3px;
  border-radius: 1px;
  background: var(--pri);
  vertical-align: -2px;
  animation: blink 1s steps(2, start) infinite;
}
@keyframes blink {
  to {
    visibility: hidden;
  }
}
.bub__act {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--t3);
  font-size: 12.5px;
}

/* ---------- Harness 公开行动轨迹 ---------- */
.harness-run {
  margin: 0 0 14px;
  overflow: hidden;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--panel-soft) 72%, var(--panel)) 0%, var(--panel) 74%);
  box-shadow: 0 1px 2px rgb(11 11 15 / 4%);
  color: var(--t2);
}

.harness-run--active {
  border-color: var(--pri-line);
  box-shadow:
    0 1px 2px rgb(11 11 15 / 4%),
    0 0 0 1px color-mix(in srgb, var(--pri-line) 45%, transparent);
}

.harness-run__hd {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 10px 12px;
  border: 0;
  background: transparent;
  color: var(--t2);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--dur) var(--ease);
}

.harness-run__hd:hover {
  background: color-mix(in srgb, var(--panel-tint) 48%, transparent);
}

.harness-run__hd:focus-visible {
  outline: 2px solid var(--pri-line);
  outline-offset: -2px;
}

.harness-run__caret {
  flex: 0 0 auto;
  width: 0;
  height: 0;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
  border-left: 5px solid var(--t3);
  transition: transform var(--dur) var(--ease);
}

.harness-run__caret--open {
  transform: rotate(90deg);
}

.harness-run__title {
  flex: 0 0 auto;
  color: var(--t1);
  font-size: 12.5px;
  font-weight: 650;
  letter-spacing: 0.01em;
}

.harness-run__count {
  flex: 0 0 auto;
  padding: 2px 6px;
  border: 1px solid var(--bd);
  border-radius: 999px;
  background: var(--panel);
  color: var(--t3);
  font: 10.5px/1.3 var(--mono);
}

.harness-run__state {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--panel-soft);
  color: var(--t3);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.45;
}

.harness-run__state--running {
  background: var(--amb-bg);
  color: var(--amb);
}

.harness-run__state--done {
  background: var(--grn-bg);
  color: var(--grn);
}

.harness-run__state--error {
  background: var(--red-bg);
  color: var(--red);
}

.harness-run__state--cancelled,
.harness-run__state--awaiting {
  background: var(--panel-sunken);
  color: var(--t3);
}

.harness-run__dot {
  width: 5px;
  height: 5px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: currentColor;
}

.harness-run--active .harness-run__state .harness-run__dot {
  animation: pulse 1.2s ease-in-out infinite;
}

.harness-run__peek {
  min-width: 0;
  margin-left: 2px;
  overflow: hidden;
  color: var(--t3);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.harness-run__body {
  padding: 12px 13px 14px;
  border-top: 1px solid var(--bd-soft);
}

.harness-steps {
  display: grid;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.harness-step {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  gap: 9px;
  align-items: start;
  padding-bottom: 15px;
}

.harness-step:last-child {
  padding-bottom: 0;
}

.harness-step__rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  align-self: stretch;
}

.harness-step__index {
  display: grid;
  place-items: center;
  width: 26px;
  height: 24px;
  flex: 0 0 auto;
  border: 1px solid var(--bd);
  border-radius: var(--r-xs);
  background: var(--panel-soft);
  color: var(--t3);
  font: 10px/1 var(--mono);
}

.harness-step--running .harness-step__index {
  border-color: var(--pri-line);
  background: var(--pri-soft);
  color: var(--pri-ink);
}

.harness-step--error .harness-step__index {
  border-color: var(--red-line);
  background: var(--red-bg);
  color: var(--red);
}

.harness-step__line {
  width: 1px;
  min-height: 10px;
  flex: 1;
  margin-top: 5px;
  background: linear-gradient(var(--bd), color-mix(in srgb, var(--bd) 25%, transparent));
}

.harness-step:last-child .harness-step__line {
  display: none;
}

.harness-step__main {
  display: grid;
  gap: 8px;
  min-width: 0;
  padding-top: 2px;
}

.harness-step__decision {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.harness-step__decision {
  color: var(--t1);
  font-size: 13.5px;
  line-height: 1.65;
}

.harness-kicker {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  margin-top: 2px;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 10.5px;
  font-weight: 650;
  line-height: 1.55;
}

.harness-step__tools {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.harness-tool {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 24px;
  padding: 2px 7px;
  border: 1px solid var(--bd);
  border-radius: var(--r-xs);
  background: var(--panel);
  color: var(--t2);
  font: 11.5px/1.35 var(--mono);
  transition: border-color var(--dur) var(--ease), background-color var(--dur) var(--ease);
}

.harness-tool__mark {
  width: 5px;
  height: 5px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--dot-ok);
}

.harness-tool__state {
  padding-left: 6px;
  border-left: 1px solid var(--bd-soft);
  color: var(--t3);
  font-family: var(--sans);
  font-size: 10.5px;
}

.harness-tool--running {
  border-color: var(--amb-line);
  background: var(--amb-bg);
  color: var(--amb);
}

.harness-tool--running .harness-tool__mark {
  background: var(--dot-run);
  animation: pulse 1.2s ease-in-out infinite;
}

.harness-tool--running .harness-tool__state {
  border-left-color: var(--amb-line);
  color: var(--amb);
}

.harness-tool--error {
  border-color: var(--red-line);
  background: var(--red-bg);
  color: var(--red);
}

.harness-tool--error .harness-tool__mark {
  background: var(--dot-err);
}

.harness-tool--error .harness-tool__state {
  border-left-color: var(--red-line);
  color: var(--red);
}

.harness-tool--cancelled {
  background: var(--panel-sunken);
  color: var(--t3);
}

.harness-tool--cancelled .harness-tool__mark {
  background: var(--dot-wait);
}

.harness-step__state {
  margin-top: 2px;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--panel-soft);
  color: var(--t3);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.45;
  white-space: nowrap;
}

.harness-step--running .harness-step__state {
  background: var(--amb-bg);
  color: var(--amb);
}

.harness-step--done .harness-step__state {
  background: var(--grn-bg);
  color: var(--grn);
}

.harness-step--error .harness-step__state {
  background: var(--red-bg);
  color: var(--red);
}

.harness-run__live {
  margin-top: 13px;
  padding: 9px 11px;
  border: 1px dashed var(--pri-line);
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--pri-soft) 62%, var(--panel));
}

.harness-run__live-kicker {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--pri-ink);
  font-size: 10.5px;
  font-weight: 650;
}

.harness-run__live p {
  margin: 5px 0 0;
  color: var(--t2);
  font-size: 12.5px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.harness-run__planning {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  color: var(--t3);
  font-size: 12px;
}

.harness-child {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 13px;
  padding: 10px 11px;
  border: 1px solid var(--pri-line);
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--pri-soft) 58%, var(--panel));
}

.harness-child__body {
  display: grid;
  gap: 4px;
  min-width: 0;
  flex: 1;
}

.harness-child__head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--t2);
  font-size: 12px;
}

.harness-child__head strong {
  min-width: 0;
  overflow: hidden;
  color: var(--t1);
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.harness-child__dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--pri);
  animation: pulse 1.2s ease-in-out infinite;
}

.harness-child__label {
  color: var(--pri-ink);
  font-size: 10.5px;
  font-weight: 650;
}

.harness-child__step {
  flex: 0 0 auto;
  color: var(--t3);
  font-size: 10.5px;
}

.harness-child__action {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--t1);
  font-size: 12.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.harness-child__retry {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--amb-bg);
  color: var(--amb);
  font-size: 10px;
  font-weight: 600;
}

.harness-child__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  color: var(--t3);
  font-size: 10.5px;
}

.harness-child__warning {
  color: var(--amb);
  font-weight: 600;
}

.harness-child__stop {
  flex: 0 0 auto;
  padding: 4px 8px;
  border: 1px solid var(--bd);
  border-radius: var(--r-xs);
  background: var(--panel);
  color: var(--t2);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  transition: color var(--dur) var(--ease), border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease);
}

.harness-child__stop:hover {
  border-color: var(--red-line);
  background: var(--red-bg);
  color: var(--red);
}

.harness-child--failed {
  border-color: var(--red-line);
  background: color-mix(in srgb, var(--red-bg) 55%, var(--panel));
}

.harness-child--failed .harness-child__dot {
  background: var(--dot-err);
  animation: none;
}

.harness-child--stale {
  border-color: var(--amb-line);
}

.harness-child--stale .harness-child__dot {
  background: var(--dot-run);
}

.harness-steps + .harness-run__planning {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--bd-soft);
}

.harness-final-label {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 3px 0 8px;
  color: var(--t2);
  font-size: 12px;
  font-weight: 650;
  letter-spacing: 0.02em;
}

.harness-final-label::after {
  content: '';
  height: 1px;
  flex: 1;
  background: linear-gradient(90deg, var(--bd), transparent);
}

/* ---------- Harness 步骤化执行过程 ---------- */
.agent-working {
  display: grid;
  gap: 5px;
  justify-items: start;
  padding: 3px 0;
  color: var(--t3);
  font-size: 13px;
  line-height: 1.6;
}
.agent-working__head {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.agent-working__preview {
  max-width: min(680px, 100%);
  padding-left: 21px;
  overflow: hidden;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.6;
  opacity: 0.82;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-working__spinner {
  width: 13px;
  height: 13px;
  flex: 0 0 auto;
  border: 2px solid var(--bd);
  border-top-color: var(--pri);
  border-radius: 50%;
  animation: agent-working-spin 0.8s linear infinite;
}
@keyframes agent-working-spin {
  to {
    transform: rotate(360deg);
  }
}

.execution {
  margin: 2px 0 12px;
  color: var(--t3);
  font-size: 13px;
}
.execution__live,
.execution__duration {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--t3);
  font-size: 12.5px;
}
.execution__duration {
  padding: 3px 7px 3px 3px;
  border: 0;
  border-radius: var(--r-sm);
  background: none;
  font: inherit;
  cursor: pointer;
}
.execution__duration:hover {
  color: var(--t2);
  background: var(--panel-tint);
}
.execution__count {
  color: var(--t3);
  opacity: 0.8;
}
.execution__steps {
  display: grid;
  gap: 12px;
  margin-top: 8px;
}
.execution-step__row {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  gap: 6px;
  align-items: start;
}
.execution-step__index {
  padding-top: 1px;
  color: var(--t3);
  font: 12px/1.65 var(--mono);
  opacity: 0.72;
}
.execution-step__main {
  min-width: 0;
}
.execution-step__title {
  display: flex;
  align-items: baseline;
  gap: 7px;
  color: var(--t2);
  line-height: 1.65;
}
.execution-step__title strong {
  font-weight: 550;
  overflow-wrap: anywhere;
}
.execution-step__badge {
  flex: 0 0 auto;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--red-bg);
  color: var(--red);
  font-size: 10px;
  font-weight: 600;
}
.execution-step__activity {
  margin: 2px 0 0;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.55;
  opacity: 0.82;
  overflow-wrap: anywhere;
}
.execution-step__toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 4px;
  padding: 2px 5px 2px 2px;
  border: 0;
  border-radius: var(--r-xs);
  background: none;
  color: var(--t3);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.execution-step__toggle:hover {
  color: var(--t2);
  background: var(--panel-tint);
}
.execution-details {
  display: grid;
  gap: 5px;
  margin: 6px 0 0 28px;
  padding: 2px 0 2px 10px;
  border-left: 2px solid var(--bd-soft);
  list-style: none;
}
.execution-detail {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.55;
}
.execution-detail__dot {
  width: 5px;
  height: 5px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--dot-ok);
  transform: translateY(-1px);
}
.execution-detail__summary {
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
}
.execution-detail__state {
  flex: 0 0 auto;
  font-size: 10.5px;
  opacity: 0.78;
}
.execution-detail--running .execution-detail__dot {
  background: var(--dot-run);
  animation: pulse 1.2s ease-in-out infinite;
}
.execution-detail--error {
  color: var(--red);
}
.execution-detail--error .execution-detail__dot {
  background: var(--dot-err);
}
.execution-detail--cancelled {
  opacity: 0.7;
}
.execution-detail--cancelled .execution-detail__dot {
  background: var(--dot-wait);
}
.execution-detail--muted {
  opacity: 0.72;
  font-style: italic;
}
.execution-detail--muted .execution-detail__dot {
  background: var(--bd-soft);
}
.execution-step--draft .execution-step__index {
  font-size: 12px;
}

.process {
  margin: 2px 0 10px;
  color: var(--t3);
  font-size: 12.5px;
}
.process__hd {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 2px 7px 2px 3px;
  border: none;
  border-radius: var(--r-sm);
  background: none;
  color: var(--t3);
  font: inherit;
  cursor: pointer;
}
.process__hd:hover {
  color: var(--t2);
  background: var(--panel-tint);
}
.process__live {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  color: var(--t3);
  opacity: 0.86;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.process__body {
  display: grid;
  gap: 7px;
  margin: 6px 0 0;
  padding-left: 10px;
  border-left: 2px solid var(--bd-strong);
}
.process__thinking {
  max-height: 220px;
  margin: 0;
  overflow-y: auto;
  color: var(--t3);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.process__draft-peek {
  margin: 4px 0 0;
  padding-left: 10px;
  border-left: 2px solid var(--bd-soft);
}
.work {
  display: grid;
  gap: 5px;
  margin: 2px 0 10px;
  color: var(--t3);
  font-size: 12.5px;
}
.work__draft {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  color: var(--t3);
  font-size: 13px;
  line-height: 1.65;
  opacity: 0.74;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}
.work__toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  justify-self: start;
  padding: 1px 5px 1px 2px;
  border: 0;
  border-radius: var(--r-sm);
  background: none;
  color: var(--t3);
  font: inherit;
  cursor: pointer;
  opacity: 0.78;
}
.work__toggle:hover {
  color: var(--t2);
  background: var(--panel-tint);
  opacity: 1;
}
.work__caret--open {
  transform: rotate(90deg);
}
.work__notes {
  display: grid;
  gap: 3px;
  margin: 1px 0 0;
  padding: 0 0 0 18px;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.6;
  opacity: 0.72;
}
.work__notes li::marker {
  color: var(--bd-strong);
}

/* ---------- 思考过程 ---------- */
/*
 * 折叠头做成一个铺满整行的按钮：比只点那个小三角好按。
 * 但样式刻意做得像「标签」而不是「按钮」—— 它是旁注，不该跟正文抢注意力，
 * 所以默认只给灰字 + 无边框，悬停时才浮出底色。
 */
/* 整块与下面的正文留一点空：思考区贴太紧会被读成正文的一部分 */
.think {
  margin-bottom: 8px;
}
.think__hd {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 6px 1px 3px;
  border: none;
  border-radius: var(--r-sm);
  background: none;
  color: var(--t3);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}
.think__hd:hover {
  color: var(--pri-ink);
  background: var(--panel-tint);
}
/*
 * 三角用纯 CSS 画，不引图标组件：这里只有一个形状，
 * 为它挂一个图标依赖不划算。currentColor 让三角跟着上面的文字色一起变。
 */
.think__caret {
  width: 0;
  height: 0;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
  border-left: 5px solid currentColor;
  transition: transform var(--dur) var(--ease);
}
.think--open .think__caret {
  transform: rotate(90deg);
}
/*
 * 思考正文。
 * - 左侧一条浅竖线 + 灰字：与正文拉开层级，读起来像「旁注」而不是「回答」
 * - max-height 自己滚：模型的长思考动辄几千字，全展开会把正文顶出屏幕 ——
 *   思考是要能撇一眼的，不是要占满视野的
 * - pre-wrap：思考里常靠换行分行推理，不保留换行会挤成一坨
 */
.think__bd {
  margin: 6px 0 0;
  padding-left: 10px;
  border-left: 2px solid var(--bd-strong);
  max-height: 220px;
  overflow-y: auto;
  color: var(--t3);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.bub__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dot-run);
  animation: pulse 1.2s ease-in-out infinite;
}
@keyframes pulse {
  50% {
    opacity: 0.3;
  }
}
.bub__err {
  margin: 6px 0 0;
  color: var(--red);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.bub__permission {
  display: flex;
  gap: 10px;
  margin-top: 8px;
  padding: 12px 14px;
  max-width: 640px;
  border: 1px solid var(--amb-line);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--amb-bg) 72%, var(--panel));
}
.bub__permission-icon {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--amb-line);
  border-radius: 50%;
  background: var(--panel);
  color: var(--amb);
  font-size: 15px;
}
.bub__permission-body {
  min-width: 0;
}
.bub__permission-title {
  display: block;
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
}
.bub__permission-text {
  margin: 4px 0 0;
  color: var(--t2);
  font-size: 13px;
  line-height: 1.65;
}
.bub__permission-ref {
  margin: 6px 0 0;
  color: var(--t3);
  font-size: 12px;
}
.bub__permission-ref code {
  font-family: var(--mono);
}
.bub__notice {
  margin: 8px 0 0;
  padding: 8px 10px;
  border: 1px solid var(--grn-line);
  border-radius: var(--r-sm);
  background: var(--grn-bg);
  color: var(--grn);
  font-size: 13px;
  line-height: 1.55;
}
.bub__cancelled {
  margin: 6px 0 0;
  color: var(--t3);
  font-size: 13px;
}

/* 链路入口：等宽小字 + 虚线下划线，读起来像"坐标"而不是"操作按钮" */
.bub__trace {
  display: inline-block;
  margin-top: 6px;
  color: var(--t3);
  font-family: var(--mono);
  font-size: 12px;
  text-decoration: none;
  border-bottom: 1px dashed var(--bd);
}
.bub__trace:hover {
  color: var(--pri-ink);
  border-bottom-color: var(--pri-line);
}

.foot {
  flex: 0 0 auto;
  padding: 0 var(--s6) var(--s5);
}
.composer {
  max-width: 820px;
  margin: 0 auto;
}
.foot__err {
  max-width: 820px;
  margin: var(--s2) auto 0;
  color: var(--red);
  font-size: 13px;
}
@media (pointer: coarse) {
  .jump-latest {
    width: 44px;
    height: 44px;
  }
}
@media (max-width: 560px) {
  .harness-run__hd {
    flex-wrap: wrap;
  }
  .harness-run__peek {
    flex-basis: 100%;
    padding-left: 13px;
  }
  .harness-child {
    align-items: flex-start;
    flex-direction: column;
  }
  .harness-child__stop {
    align-self: flex-end;
  }
  .harness-step {
    grid-template-columns: 27px minmax(0, 1fr);
  }
  .harness-step__state {
    grid-column: 2;
    justify-self: start;
    margin-top: -5px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .jump-latest,
  .turn-rail__line,
  .turn-rail__tip,
  .history-more {
    transition: none;
  }
  .jump-latest:hover {
    transform: none;
  }
  .bub__md--streaming :deep(> :last-child)::after,
  .bub__md--plain.bub__md--streaming::after,
  .bub__dot,
  .harness-run__dot,
  .harness-tool__mark,
  .agent-working__spinner {
    animation: none;
  }
}
</style>
