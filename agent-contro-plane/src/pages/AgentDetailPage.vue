<script setup lang="ts">
/*
 * Agent 详情：按域分区编辑一束行（身份 / 引用 / 运行时 / 记忆 / 工作区 / 子 Agent）。
 *
 * <h2>一、为什么是「表单」而不是「配置清单 + 只读说明」</h2>
 * 这一页是 agent 的唯一编辑入口：库里那 6 张表的每一列都要能在这里改到，
 * 否则就得回去写 SQL，而写 SQL 的路径不经过校验（引用完整性、类型与字段匹配都在
 * 保存接口里）。所以页面的完整度直接等于治理的完整度。
 *
 * <h2>二、三态开关必须渲染成三选</h2>
 * 「未设置 / 开启 / 关闭」在装配期是三种不同结果：未设置不下发 setter（框架改默认值
 * 平台跟着变），关闭则把当前默认值钉死。用复选框渲染会把 null 一保存写成 false ——
 * 那一刻框架的默认值就永久失效了，而且没有任何地方会提示。见 TriStateSelect。
 *
 * <h2>三、REACT 与 HARNESS 不是两套页面</h2>
 * 同一份行束，只是哪些域有内容不同：REACT 没有 memory 与 workspace，也没有子 agent。
 * 页面按类型隐藏这些域，同时在后端校验之外把"配了也不生效"的字段直接藏起来 ——
 * 例如 HARNESS 上的 conflict-policy、REACT 上的 13 个 disable-* 开关。
 * 隐藏的域保存时一律提交 null，而不是提交一堆空对象（空对象在库里是"有行"）。
 *
 * <h2>四、保存 / 发布 / 回滚的分工</h2>
 * 保存 = 落库（草稿），agent 行为不变；
 * 发布 = 装配实例（引用它的其它 agent 也会被重建）+ 写版本快照；
 * 回滚 = 写库、不装配，要生效得再发布一次。
 */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import { ArrowDown, ArrowUp } from '@element-plus/icons-vue';
import {
  agentVersions,
  deleteAgent,
  getAgent,
  getAgentPermissions,
  listAgents,
  listMcpServers,
  listModels,
  listMiddlewareCatalog,
  listPrompts,
  listSkills,
  listToolCatalog,
  listToolGroups,
  publishAgent,
  reloadAgent,
  rollbackAgent,
  saveAgent,
} from '@/api/controlplane';
import type {
  AgentDefinitionBundle,
  AgentMemoryEntity,
  AgentRuntimeEntity,
  AgentSubAgentEntity,
  AgentWorkspaceEntity,
  TriState,
} from '@/api/controlplane/types';
import { confirmDeleteAction, notifyFailure, notifyPublish, notifySuccess } from '@/features/controlplane/feedback';
import { confirmAction } from '@/features/controlplane/confirmation';
import { editableCopy } from '@/lib/clone';
import { createDefaultHarnessMemory } from '@/lib/harnessMemory';
import { STATE_STORE_OPTIONS, normalizeStateStore } from '@/lib/stateStore';
import { queryKeys } from '@/lib/queryKeys';
import {
  chatLink,
  mcpLink,
  middlewareLink,
  promptsLink,
  sessionsLink,
  skillsLink,
  storageLink,
  toolsLink,
  tracesLink,
  workspaceLink,
} from '@/lib/links';
import { modelSelectOptions, withCurrentModel } from '@/lib/modelOptions';
import PageHeader from '@/components/ui/PageHeader.vue';
import PaneCard from '@/components/ui/PaneCard.vue';
import AppCard from '@/components/ui/AppCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import AppNote from '@/components/ui/AppNote.vue';
import FieldHelp from '@/components/ui/FieldHelp.vue';
import FieldLabel from '@/components/ui/FieldLabel.vue';
import TriStateSelect from '@/components/ui/TriStateSelect.vue';
import HarnessContextAdvancedDialog from '@/components/controlplane/HarnessContextAdvancedDialog.vue';
import VersionsPanel from '@/components/controlplane/VersionsPanel.vue';

const props = defineProps<{ agentId: string }>();
const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();

const { data: bundle, isLoading, error } = useQuery({
  queryKey: computed(() => queryKeys.agent(props.agentId)),
  queryFn: () => getAgent(props.agentId),
});

const {
  data: permissionPreview,
  isLoading: permissionLoading,
  error: permissionError,
} = useQuery({
  queryKey: computed(() => queryKeys.agentPermissions(props.agentId)),
  queryFn: () => getAgentPermissions(props.agentId),
});

/** 编辑副本：抽屉外的一切只读，改动都在这里累积，保存时整束提交。 */
const draft = ref<AgentDefinitionBundle | null>(null);

/**
 * 整束 → 可编辑草稿。两件事一起做，因为它们都是"数据进编辑态之前必须完成"的转换：
 *
 * <ol>
 *   <li><b>脱代理</b>：vue-query 的 data 是 reactive 代理，直接 structuredClone
 *       会抛 DataCloneError（"#<Object> could not be cloned."），整页白屏。</li>
 *   <li><b>归一化状态存储</b>：库里那一列可能还是历史遗留的任意串（早期存的是文件目录路径），
 *       而这里的下拉只认 'mysql' / ''。不归一化就会显示成空白 —— 看起来像"没开"，
 *       用户顺手一点保存就把这一列真正的语义改掉了。见 lib/stateStore.ts。</li>
 * </ol>
 */
function toDraft(value: AgentDefinitionBundle): AgentDefinitionBundle {
  const copy = editableCopy(value);
  if (copy.runtime) {
    copy.runtime.stateStore = normalizeStateStore(copy.runtime.stateStore);
    // 旧版本快照可能没有这次新增的列；按数据库默认值显示，避免保存前出现空下拉。
    copy.runtime.contextPolicyMode ??= 'DEFAULT';
    if (copy.agent.agentType === 'HARNESS' && copy.runtime.contextPolicyMode === 'OFF') {
      copy.runtime.contextPolicyMode = 'DEFAULT';
    }
  }
  if (copy.memory) copy.memory.memoryFlushMode ??= 'THROTTLED';
  copy.toolGroupKeys ??= [];
  return copy;
}

watch(
  bundle,
  (value) => {
    draft.value = value ? toDraft(value) : null;
  },
  { immediate: true },
);

const activeTab = ref(typeof route.query.tab === 'string' ? route.query.tab : 'identity');
watch(activeTab, (tab) => {
  void router.replace({ query: { ...route.query, tab } });
});

const isHarness = computed(() => draft.value?.agent.agentType === 'HARNESS');
/*
 * 返回目标由「从哪个列表进来的」决定，而不是由 agent 类型决定。
 *
 * <p>同一个组件挂在两条路由上（/agents/:agentId 与 /harness/:agentId），
 * 用户在 Agents 列表里翻到 harness 的卡片时也应该能点进来看，
 * 这时按类型硬跳到 /harness 会让他丢掉原来的浏览位置。
 */
const backTarget = computed(() =>
  route.name === 'harness-detail'
    ? { path: '/harness', label: '返回 Harness 工作台' }
    : { path: '/agents', label: '返回智能体列表' },
);
/**
 * 相关页面 —— 这一条 agent 在别处留下的东西。
 *
 * <p>这些入口是**离开**这一页去看运行结果，与右上角改定义的动作性质不同。
 * 页头只保留「去对话」这一最常用入口，其余收进「更多」菜单，
 * 既不让四个导航词与发布/删除抢注意力，也不丢掉任何入口。
 *
 * <p>记忆落到状态存储的**列表页**而不是某张表：表名 = state_table ?: agent 名（见 lib/stateStore.ts），
 * 而 state_table 没有页面入口、前端类型里也没有这一列 —— 凭 agent 名猜表名，
 * 在"表名被显式配过"或"改名留下的残留表"这两种情况下会跳到一张不存在的表上。
 * 列表页有「归属 agent」一列，落点明确、永远正确，多花一次点击换掉一类静默跳错。
 *
 * <p>工作区只给 HARNESS：REACT 没有 workspace 行，跳过去只会看到"地址里的 agent 不在工作区清单里"。
 */
const relatedLinks = computed<Array<{ label: string; to: string }>>(() => {
  const name = props.agentId;
  if (!name) return [];
  const items = [
    { label: '去对话', to: chatLink(name) },
    { label: '执行链路', to: tracesLink({ agentId: name }) },
    { label: '会话记录', to: sessionsLink({ agentId: name }) },
    { label: '记忆', to: storageLink() },
  ];
  if (isHarness.value) items.push({ label: '工作区', to: workspaceLink(name) });
  return items;
});
const chatPath = computed(() => (props.agentId ? chatLink(props.agentId) : ''));
const moreLinks = computed(() => relatedLinks.value.filter((item) => item.label !== '去对话'));

function handleMoreCommand(command: string): void {
  if (command.startsWith('link:')) {
    void router.push(command.slice(5));
    return;
  }
  if (command === 'reload') {
    reloadMutation.mutate();
    return;
  }
  if (command === 'delete') void confirmDelete();
}

const rt = computed(() => draft.value?.runtime ?? null);
const ws = computed(() => draft.value?.workspace ?? null);
const mm = computed(() => draft.value?.memory ?? null);
const ref0 = computed(() => draft.value?.ref ?? null);

function enableHarnessMemoryConfig() {
  if (!draft.value || !isHarness.value) return;
  draft.value.memory = createDefaultHarnessMemory(draft.value.agent.agentName);
}

// 间隔只对 THROTTLED 有意义，切换模式时清掉旧值，避免保存一个无效组合。
watch(
  () => mm.value?.memoryFlushMode,
  (mode) => {
    if (mm.value && mode !== 'THROTTLED') mm.value.memoryFlushIntervalMs = null;
  },
);

// ==================== 可选引用项 ====================

/* 模型下拉的候选：库里那份 md_model 清单（见 lib/modelOptions.ts 的口径说明）。 */
const { data: models } = useQuery({ queryKey: queryKeys.models, queryFn: listModels });

const modelOptions = computed(() => modelSelectOptions(models.value));
/** 某个字段自己的候选：清单 + 该字段当前的值（存量数据可能是 Bean 名，见 lib/modelOptions.ts）。 */
function modelOptionsFor(current: string | null): ReturnType<typeof modelSelectOptions> {
  return withCurrentModel(modelOptions.value, current);
}

const { data: prompts } = useQuery({ queryKey: queryKeys.prompts, queryFn: listPrompts });
const { data: skills } = useQuery({ queryKey: queryKeys.skills, queryFn: listSkills });
const { data: mcpServers } = useQuery({ queryKey: queryKeys.mcpServers, queryFn: listMcpServers });
const { data: tools } = useQuery({ queryKey: queryKeys.toolCatalog, queryFn: listToolCatalog });
const { data: toolGroups } = useQuery({ queryKey: queryKeys.toolGroups, queryFn: listToolGroups });
const { data: middleware } = useQuery({
  queryKey: queryKeys.middlewareCatalog,
  queryFn: listMiddlewareCatalog,
});
/** 其它 agent 名：子 agent 可以是 REACT 或 HARNESS，不能自引用或重复声明。 */
const { data: agentRows } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });

const usableMcp = computed(() => (mcpServers.value ?? []).filter((row) => row.enabled !== false));
const subAgentOptions = computed(() =>
  (agentRows.value ?? [])
    .map((row) => ({
      name: row.agentName,
      displayName: row.displayName || row.agentName,
      description: row.description,
      typeLabel: row.agentType === 'HARNESS' ? '编排型' : '能力型',
    }))
    .filter((item) => item.name !== props.agentId)
    .sort((a, b) => a.name.localeCompare(b.name)),
);

// ==================== 引用分组：页面只露数量，明细进弹窗 ====================

type RefKind = 'prompt' | 'tools' | 'toolGroups' | 'middleware' | 'skills' | 'mcp';

interface RefGroupMeta {
  kind: RefKind;
  title: string;
  link: string;
}

const REF_GROUPS: RefGroupMeta[] = [
  { kind: 'prompt', title: '提示词', link: promptsLink() },
  { kind: 'tools', title: '工具', link: toolsLink() },
  { kind: 'toolGroups', title: '工具组', link: '/tool-groups' },
  { kind: 'middleware', title: '中间件', link: middlewareLink() },
  { kind: 'skills', title: '技能', link: skillsLink() },
  { kind: 'mcp', title: '外部工具服务', link: mcpLink() },
];

const REF_GROUP_HELP: Record<RefKind, string> = {
  prompt: '选择智能体启动时注入的系统提示词。',
  tools: '直接授予该智能体调用的工具；实际执行仍受权限规则约束。',
  toolGroups: '按场景绑定一组工具，工具组可由关联技能激活。',
  middleware: '在模型调用前后执行横跨多个步骤的通用逻辑。',
  skills: '为该智能体预加载可复用的操作流程和领域能力。',
  mcp: '绑定通过模型上下文协议接入的外部工具服务。',
};

function refValues(kind: RefKind): string[] {
  if (kind === 'toolGroups') return draft.value?.toolGroupKeys ?? [];
  const row = ref0.value;
  if (!row) return [];
  if (kind === 'prompt') return row.promptKey ? [row.promptKey] : [];
  if (kind === 'tools') return row.tools ?? [];
  if (kind === 'middleware') return row.middleware ?? [];
  if (kind === 'skills') return row.skillNames ?? [];
  return row.mcpNames ?? [];
}

function refCount(kind: RefKind): number {
  return refValues(kind).length;
}

const refGroups = computed(() =>
  REF_GROUPS.map((group) => ({ ...group, count: refCount(group.kind) })),
);

const activeRefKind = ref<RefKind | null>(null);
const refDialogOpen = computed({
  get: () => activeRefKind.value !== null,
  set: (open: boolean) => {
    if (!open) activeRefKind.value = null;
  },
});

const activeRefGroup = computed(
  () => REF_GROUPS.find((group) => group.kind === activeRefKind.value) ?? null,
);

const activePromptKey = computed<string>({
  get: () => ref0.value?.promptKey ?? '',
  set: (value) => {
    const row = ref0.value;
    if (!row) return;
    row.promptKey = value || null;
  },
});

const activeRefValues = computed<string[]>({
  get: () => (activeRefKind.value ? refValues(activeRefKind.value) : []),
  set: (value) => {
    const row = ref0.value;
    const kind = activeRefKind.value;
    if (!kind) return;
    const next = value.length ? value : null;
    if (kind === 'toolGroups') {
      draft.value!.toolGroupKeys = next;
      return;
    }
    if (!row) return;
    if (kind === 'tools') row.tools = next;
    else if (kind === 'middleware') row.middleware = next;
    else if (kind === 'skills') row.skillNames = next;
    else if (kind === 'mcp') row.mcpNames = next;
  },
});

interface RefOption {
  value: string;
  label: string;
  note?: string;
  disabled?: boolean;
}

const activeRefOptions = computed<RefOption[]>(() => {
  switch (activeRefKind.value) {
    case 'prompt':
      return (prompts.value ?? []).map((item) => ({
        value: item.promptKey,
        label: item.displayName,
        note: item.promptKey,
      }));
    case 'tools':
      return (tools.value ?? []).map((item) => ({
        value: item.beanName,
        label: item.name,
        note: item.beanName,
      }));
    case 'toolGroups':
      return (toolGroups.value ?? []).map((item) => ({
        value: item.groupKey,
        label: item.displayName,
        note: `${item.groupKey} · ${item.skillName}`,
        disabled: !item.enabled,
      }));
    case 'middleware':
      return (middleware.value ?? []).map((item) => ({
        value: item.beanName,
        label: item.simpleName,
        note: item.beanName,
      }));
    case 'skills':
      return (skills.value ?? []).map((item) => ({
        value: item.skillName,
        label: item.displayName,
        note: item.skillName,
      }));
    case 'mcp':
      return usableMcp.value.map((item) => ({
        value: item.serverName,
        label: item.displayName,
        note: item.serverName,
      }));
    default:
      return [];
  }
});

// ==================== 三态开关的清单 ====================

/**
 * 只挑出「类型正好是 TriState」的键。
 *
 * 这样清单本身就有类型保证：往数组里加一个 Boolean 的字段会直接编译不过，
 * 而不是等运行时把 null 写成 false 才发现（那正是这一页最怕的事）。
 */
type TriStateKey<T> = { [K in keyof T]-?: T[K] extends TriState ? K : never }[keyof T];

const runtimeToggles: Array<{
  key: TriStateKey<AgentRuntimeEntity>;
  label: string;
  description: string;
}> = [
  {
    key: 'checkRunning',
    label: '运行状态检查',
    description: '调用工具前检查智能体是否仍处于可执行状态',
  },
  {
    key: 'stopOnReject',
    label: '权限拒绝后停止',
    description: '工具调用被权限拒绝时结束本轮执行',
  },
  {
    key: 'enableMetaTool',
    label: '工具检索与切换',
    description: '允许模型通过元工具查找并激活可用工具',
  },
  {
    key: 'enableTaskList',
    label: '任务列表',
    description: '允许模型创建和维护多步骤任务清单',
  },
  {
    key: 'enablePendingToolRecovery',
    label: '待处理工具恢复',
    description: '恢复此前中断或尚未完成的异步工具调用',
  },
];

const compactionToggles: Array<{
  key: TriStateKey<AgentMemoryEntity>;
  label: string;
  description: string;
}> = [
  {
    key: 'flushBeforeCompact',
    label: '压缩前写入记忆',
    description: '上下文即将压缩时，先把当前会话中值得长期保留的信息写入记忆。',
  },
];

type WorkspaceToggleItem = {
  key: TriStateKey<AgentWorkspaceEntity>;
  label: string;
  description: string;
};

const workspaceToggleGroups: Array<{
  key: string;
  title: string;
  description: string;
  items: WorkspaceToggleItem[];
}> = [
  {
    key: 'context',
    title: '工作区与文件',
    description: '管理工作区上下文、文件访问、命令执行和路径引用能力。',
    items: [
      {
        key: 'useLegacyXmlWorkspaceContext',
        label: '旧版工作区上下文',
        description: '使用旧版结构化格式注入工作区上下文，仅用于兼容历史行为。',
      },
      {
        key: 'disableWorkspaceContext',
        label: '禁用工作区上下文',
        description: '不再把工作区文件和环境信息注入模型上下文。',
      },
      {
        key: 'disableFilesystemTools',
        label: '禁用文件系统工具',
        description: '关闭读取、写入和浏览工作区文件的能力。',
      },
      {
        key: 'disableShellTool',
        label: '禁用命令执行工具',
        description: '关闭在工作区中执行系统命令的能力。',
      },
      {
        key: 'disableAtPathExpansion',
        label: '禁用路径引用展开',
        description: '禁止在消息中通过 @ 路径自动读取并展开文件内容。',
      },
    ],
  },
  {
    key: 'session',
    title: '会话与记忆',
    description: '管理记忆工具、自动记忆钩子、对话记录和会话持久化。',
    items: [
      {
        key: 'disableMemoryTools',
        label: '禁用记忆工具',
        description: '关闭智能体主动检索和保存长期记忆的工具。',
      },
      {
        key: 'disableMemoryHooks',
        label: '禁用记忆钩子',
        description: '关闭会话过程中的自动记忆写入和整理钩子。',
      },
      {
        key: 'disableTranscript',
        label: '禁用对话记录',
        description: '关闭完整对话记录的持久化。',
      },
      {
        key: 'disableSessionPersistence',
        label: '禁用会话持久化',
        description: '关闭会话状态落库，刷新或重启后无法继续原会话。',
      },
    ],
  },
  {
    key: 'skills',
    title: '技能',
    description: '管理技能总开关和运行时动态技能加载。',
    items: [
      {
        key: 'skillsEnabled',
        label: '启用技能',
        description: '允许该智能体加载和使用已绑定的技能。',
      },
      {
        key: 'disableDynamicSkills',
        label: '禁用动态技能',
        description: '禁止在运行时动态加载新的技能。',
      },
    ],
  },
  {
    key: 'planning',
    title: '任务规划',
    description: '管理计划生成以及计划模式中的命令权限。',
    items: [
      {
        key: 'enablePlanMode',
        label: '计划模式',
        description: '允许智能体先生成计划，再按计划执行多步骤任务。',
      },
      {
        key: 'planModeAllowShell',
        label: '计划模式命令权限',
        description: '允许计划模式中的步骤调用命令执行工具。',
      },
    ],
  },
  {
    key: 'subagents',
    title: '子智能体',
    description: '管理子智能体调度、动态发现和同步执行。',
    items: [
      {
        key: 'subagentForceSync',
        label: '强制子智能体同步执行',
        description: '父智能体必须等待子智能体结果返回后才能继续。',
      },
      {
        key: 'disableSubagents',
        label: '禁用子智能体',
        description: '关闭当前编排型智能体调用子智能体的能力。',
      },
      {
        key: 'disableDynamicSubagents',
        label: '禁用动态子智能体',
        description: '禁止在运行时动态创建或发现子智能体。',
      },
    ],
  },
  {
    key: 'tools',
    title: '工具与诊断',
    description: '管理工具配置能力和智能体运行链路日志。',
    items: [
      {
        key: 'disableToolsConfig',
        label: '禁用工具配置能力',
        description: '关闭智能体在运行时调整工具配置的能力。',
      },
      {
        key: 'agentTracingLogEnabled',
        label: '智能体链路日志',
        description: '记录智能体运行链路的详细日志，便于排查执行过程。',
      },
    ],
  },
];

/**
 * REACT 专有的三项技能策略（都出自框架的 ReActAgent.Builder，HarnessAgent.Builder 上没有对应方法）。
 *
 * 它们 2026-09-22 从 md_agent_workspace 迁到了 md_agent_runtime，所以键类型跟着换成 runtime 实体，
 * 渲染位置也换到「运行时」页 —— 之前它们落在 HARNESS 专有的「工作区」页里，
 * 而那一页对 REACT 是整体隐藏的，结果是这三项在页面上根本改不到（后端认、装配读、页面没有入口）。
 */
const reactOnlySkillToggles: Array<{
  key: TriStateKey<AgentRuntimeEntity>;
  label: string;
  description: string;
}> = [
  {
    key: 'dynamicSkillsEnabled',
    label: '动态技能',
    description: '允许智能体在运行时加载和启用技能',
  },
  {
    key: 'skillCodeExecutionEnabled',
    label: '技能代码执行',
    description: '允许技能在受控目录中执行代码',
  },
];

/**
 * 三态开关的通用存取。
 *
 * 清单本身用 TriStateKey 做了编译期收窄（见上），但存取这里刻意用 string 索引：
 * 模板里对一个"联合键"赋值时 TS 会把写入类型收成 never，为了绕开它写一堆断言
 * 反而会把真正的类型错误藏起来。清单负责"只能列三态字段"，存取负责"能跑"。
 */
function toggleValue(host: object | null | undefined, key: string): TriState {
  const value = (host as Record<string, TriState> | null | undefined)?.[key];
  return value ?? null;
}

function setToggle(host: object | null | undefined, key: string, value: TriState) {
  if (!host) return;
  (host as Record<string, TriState>)[key] = value;
}

function skillManageTriState(key: 'autoPromote' | 'securityScan'): TriState {
  const value = ws.value?.skillManageConfig?.[key];
  return typeof value === 'boolean' ? value : null;
}

function setSkillManageTriState(
  key: 'autoPromote' | 'securityScan',
  value: TriState,
) {
  const current = ws.value;
  if (!current) return;
  const config = { ...(current.skillManageConfig ?? {}) };
  if (value === null) delete config[key];
  else config[key] = value;
  current.skillManageConfig = Object.keys(config).length > 0 ? config : null;
}

function skillManageText(key: 'draftsDir' | 'mainDir'): string {
  const value = ws.value?.skillManageConfig?.[key];
  return typeof value === 'string' ? value : '';
}

function setSkillManageText(key: 'draftsDir' | 'mainDir', value: string) {
  const current = ws.value;
  if (!current) return;
  const config = { ...(current.skillManageConfig ?? {}) };
  const trimmed = value.trim();
  if (trimmed === '') delete config[key];
  else config[key] = trimmed;
  current.skillManageConfig = Object.keys(config).length > 0 ? config : null;
}

const advancedContextOpen = ref(false);

const contextPolicyIsCustom = computed(() => rt.value?.contextPolicyMode === 'CUSTOM');

function openHarnessMemoryAdvanced() {
  activeTab.value = 'memory';
}

function enableContextCustomMode() {
  if (rt.value) rt.value.contextPolicyMode = 'CUSTOM';
}

function memoryFlushModeLabel(mode: AgentMemoryEntity['memoryFlushMode']): string {
  if (mode === 'ALWAYS') return '每次调用';
  if (mode === 'THROTTLED') return '按间隔节流';
  if (mode === 'COMPACTION_ONLY') return '仅压缩前';
  return '未设置';
}

const contextAdvancedCount = computed(() => {
  if (!mm.value) return 0;
  return [mm.value.truncateArgs, mm.value.prune].filter(
    (value) => value && Object.keys(value).length > 0,
  ).length;
});

function applyContextAdvanced(value: {
  truncateArgs: Record<string, unknown> | null;
  prune: Record<string, unknown> | null;
}) {
  if (!mm.value) return;
  mm.value.truncateArgs = value.truncateArgs;
  mm.value.prune = value.prune;
}

/**
 * 身份域的必填项。
 *
 * <p>displayName 是必填（后端 validateAgentContent 也拦）。保存前先在页面上拦住，
 * 避免最后一次往返才吃到一句后端 400。
 *
 * <p>保存与发布共用同一道闸：发布本来就会先保存（见 publishMutation 的注释），
 * 让两个按钮的判断不一致，只会制造"点保存不报错、点发布才报错"这种看起来像 bug 的现象。
 */
const identityProblems = computed(() => {
  const problems: string[] = [];
  if (!draft.value?.agent?.displayName?.trim()) problems.push('显示名不能为空');
  return problems;
});

// ==================== 类型 ====================
//
// 类型创建后不可变更（后端 saveAgent 里强制），所以这里没有"切换类型"的逻辑。
// 原先那套 onTypeChange 要在切换的瞬间清掉另一条链的域（workspace / memory / 子 agent），
// 而那是把数据完整性放在了前端 —— API 直调、脚本、并发编辑都能绕过它，
// 留下"类型是 REACT 却带着 workspace 行"这种要很久以后才暴露的脏数据。
// 现在类型只在「身份」页只读展示；要另一种形态，去对应入口新建。

// ==================== 子 Agent ====================

function blankSubAgent(sortOrder: number): AgentSubAgentEntity {
  return {
    subName: '',
    sortOrder,
    subDescription: null,
    workspaceMode: null,
    workspacePath: null,
    inlineAgentsBody: null,
    modelRef: null,
    maxIters: null,
    steps: null,
    temperature: null,
    topP: null,
    variant: null,
    mode: null,
    hidden: null,
    persistSession: null,
    inheritParentPermissions: null,
    exposeToUser: null,
    tools: null,
    skills: null,
    remote: null,
    url: null,
    headers: null,
    remoteStreaming: null,
    remoteStreamDetail: null,
    remoteAskPolicy: null,
    remoteContextAttributes: null,
  };
}

const subAgentDialogOpen = ref(false);
const subAgentEditingIndex = ref<number | null>(null);
const subAgentDraft = ref<AgentSubAgentEntity | null>(null);
const subAgentDialogTitle = computed(() =>
  subAgentEditingIndex.value === null ? '新增子智能体' : '编辑子智能体',
);
const subAgentDialogOptions = computed(() => {
  const used = new Set(
    (draft.value?.subAgents ?? [])
      .filter((_, index) => index !== subAgentEditingIndex.value)
      .map((row) => row.subName)
      .filter(Boolean),
  );
  return subAgentOptions.value.map((item) => ({ ...item, disabled: used.has(item.name) }));
});
const canSaveSubAgent = computed(() => Boolean(subAgentDraft.value?.subName.trim()));

function openCreateSubAgent() {
  const rows = draft.value?.subAgents ?? [];
  subAgentEditingIndex.value = null;
  subAgentDraft.value = blankSubAgent(rows.length);
  subAgentDialogOpen.value = true;
}

function openEditSubAgent(index: number) {
  const row = draft.value?.subAgents?.[index];
  if (!row) return;
  subAgentEditingIndex.value = index;
  subAgentDraft.value = editableCopy(row);
  subAgentDialogOpen.value = true;
}

function saveSubAgentDraft() {
  const current = draft.value;
  const edited = subAgentDraft.value;
  if (!current || !edited || !canSaveSubAgent.value) return;
  const rows = [...(current.subAgents ?? [])];
  const saved = editableCopy(edited);
  if (subAgentEditingIndex.value === null) rows.push(saved);
  else rows[subAgentEditingIndex.value] = saved;
  current.subAgents = rows.map((row, index) => ({ ...row, sortOrder: index }));
  subAgentDialogOpen.value = false;
}

function subAgentDisplayName(row: AgentSubAgentEntity): string {
  return (
    subAgentOptions.value.find((item) => item.name === row.subName)?.displayName ??
    (row.subName || '未选择子智能体')
  );
}

function subAgentDescription(row: AgentSubAgentEntity): string {
  const own = row.subDescription?.trim();
  if (own) return own;
  const target = subAgentOptions.value.find((item) => item.name === row.subName);
  return target?.description?.trim() || '暂未填写派发职责说明';
}

function subAgentCardMeta(row: AgentSubAgentEntity): string[] {
  const items: string[] = [];
  if (row.mode === 'PRIMARY') items.push('仅主智能体');
  else if (row.mode === 'SUBAGENT') items.push('仅子智能体');
  else if (row.mode === 'ALL') items.push('全部运行场景');
  if (row.workspaceMode === 'ISOLATED') items.push('独立工作区');
  else if (row.workspaceMode === 'SHARED') items.push('共享工作区');
  if (row.maxIters !== null && row.maxIters !== undefined) items.push(`最多 ${row.maxIters} 轮`);
  return items.length > 0 ? items.slice(0, 3) : ['默认执行配置'];
}

function removeSubAgent(index: number) {
  const rows = [...(draft.value?.subAgents ?? [])];
  rows.splice(index, 1);
  // sortOrder 重排：它决定 harness 呈现给模型的先后，空洞会让顺序变得不可预期
  draft.value!.subAgents = rows.map((row, i) => ({ ...row, sortOrder: i }));
}

function moveSubAgent(index: number, delta: number) {
  const rows = [...(draft.value?.subAgents ?? [])];
  const target = index + delta;
  if (target < 0 || target >= rows.length) return;
  [rows[index], rows[target]] = [rows[target], rows[index]];
  draft.value!.subAgents = rows.map((row, i) => ({ ...row, sortOrder: i }));
}

// ==================== 版本 ====================

const { data: versions, isLoading: versionsLoading } = useQuery({
  queryKey: computed(() => queryKeys.resourceVersions('agent', props.agentId)),
  queryFn: () => agentVersions(props.agentId),
});

// ==================== 写操作 ====================

const saveMutation = useMutation({
  mutationFn: () => saveAgent(props.agentId, draft.value!),
  onSuccess: (saved) => {
    // 后端回的是「落库后的权威整束」，用它替换草稿 = 立刻反映服务端补齐的字段
    // （version 自增、publishedVersion 归位）。同样要脱代理，理由同上。
    draft.value = toDraft(saved);
    void queryClient.invalidateQueries({ queryKey: queryKeys.agents });
    void queryClient.invalidateQueries({ queryKey: queryKeys.agentPermissions(props.agentId) });
    notifySuccess('已保存为草稿');
  },
  onError: (err) => notifyFailure(err, '保存失败'),
});

/**
 * 发布 = 先保存再发布。
 *
 * 不能只发布不保存：页面上的改动还在草稿里，直接发布会把"上一次保存的内容"装配出去，
 * 而用户以为发的是屏幕上这一份 —— 这类误会最难发现（页面上看着是新的，线上是旧的）。
 */
const publishMutation = useMutation({
  mutationFn: async () => {
    await saveMutation.mutateAsync();
    return publishAgent(props.agentId, changeNote.value || undefined);
  },
  onSuccess: (result) => {
    changeNote.value = '';
    void queryClient.invalidateQueries({ queryKey: queryKeys.agents });
    void queryClient.invalidateQueries({ queryKey: queryKeys.agent(props.agentId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.agentPermissions(props.agentId) });
    void queryClient.invalidateQueries({ queryKey: ['versions'] });
    notifyPublish(result);
  },
  onError: (err) => notifyFailure(err, '发布失败'),
});

const rollbackMutation = useMutation({
  mutationFn: (version: number) => rollbackAgent(props.agentId, version),
  onSuccess: (_r, version) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.agent(props.agentId) });
    void queryClient.invalidateQueries({ queryKey: ['versions'] });
    notifySuccess(`已回滚到 v${version}`);
  },
  onError: (err) => notifyFailure(err, '回滚失败'),
});

const reloadMutation = useMutation({
  mutationFn: () => reloadAgent(props.agentId),
  onSuccess: () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.agents });
    notifySuccess('已重建实例');
  },
  onError: (err) => notifyFailure(err, '重建失败'),
});

const deleteMutation = useMutation({
  mutationFn: () => deleteAgent(props.agentId),
  onSuccess: () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.agents });
    notifySuccess('已删除');
    void router.push('/agents');
  },
  onError: (err) => notifyFailure(err, '删除失败'),
});

const busy = computed(
  () => saveMutation.isPending.value || publishMutation.isPending.value || deleteMutation.isPending.value,
);

function permissionModeLabel(value: string | null | undefined): string {
  if (value === 'DEFAULT') return '未命中规则时询问';
  if (value === 'DONT_ASK') return '无法询问时拒绝';
  if (value === 'EXPLORE') return '探索模式';
  if (value === 'ACCEPT_EDITS') return '编辑模式';
  return '兼容现有行为';
}

function agentTypeLabel(value: string): string {
  if (value === 'HARNESS') return '编排型智能体';
  if (value === 'REACT' || value === 'CAPABILITY') return '能力型智能体';
  return '智能体';
}

function permissionBehaviorLabel(value: string): string {
  if (value === 'ALLOW') return '允许';
  if (value === 'ASK') return '需要确认';
  if (value === 'DENY') return '拒绝';
  return value;
}

function permissionBehaviorTone(value: string): 'ok' | 'rw' | 'err' | 'off' {
  if (value === 'ALLOW') return 'ok';
  if (value === 'ASK') return 'rw';
  if (value === 'DENY') return 'err';
  return 'off';
}

const permissionToolCount = computed(() => permissionPreview.value?.tools?.length ?? 0);
const permissionRuleCount = computed(() =>
  (permissionPreview.value?.tools ?? []).reduce(
    (count, tool) => count + tool.matchingRules.length,
    0,
  ),
);

/** 发布时写入快照的变更说明。 */
const changeNote = ref('');

/**
 * 状态口语化。
 *
 * status 只说「有没有未发布改动」，loaded 才说「实例在不在」。
 * 两者必须一起读：页面上写着"已发布"而实例其实是旧的，是最容易误判线上行为的情况。
 */
function statusText(): string {
  const row = draft.value;
  if (!row) return '';
  if (row.agent.enabled === false) return '已停用';
  const base =
    row.agent.status === 'PUBLISHED'
      ? '已发布'
      : row.agent.publishedVersion === null
        ? '未发布'
        : '有改动待发布';
  if (row.agent.publishedVersion === null) return base;
  return row.agent.status === 'PUBLISHED' ? base : `${base} · 线上是 v${row.agent.publishedVersion}`;
}

function statusTone(): 'ok' | 'off' | 'rw' {
  const row = draft.value;
  if (!row) return 'rw';
  if (row.agent.enabled === false) return 'off';
  return row.agent.status === 'PUBLISHED' ? 'ok' : 'rw';
}

async function confirmDelete() {
  const ok = await confirmDeleteAction({
    entity: '智能体',
    name: draft.value?.agent.displayName || '当前智能体',
    detail: '它的引用、运行时、记忆、工作区与子 Agent 行会一起删除，且不可恢复。',
  });
  if (!ok) return;
  deleteMutation.mutate();
}

async function confirmRollback(version: number) {
  const ok = await confirmAction({
    title: '回滚版本',
    message: `将智能体配置回滚到 v${version}？`,
    detail: '回滚会生成一个新版本，线上实例需要重新发布后才会生效。',
    confirmText: '回滚',
    tone: 'warning',
  });
  if (!ok) return;
  rollbackMutation.mutate(version);
}
</script>

<template>
  <!--
    面包屑放在三个分支之外：详情页的失败态是一行裸文案时，用户手里没有返回入口。
    数据没到也要能退出去。
  -->
  <div class="row breadcrumb">
    <el-button size="small" @click="router.push(backTarget.path)">← {{ backTarget.label }}</el-button>
    <span class="hint">/</span>
    <span class="hint">{{ agentId }}</span>
  </div>

  <div v-if="isLoading" class="loading">加载中…</div>
  <AppCard v-else-if="error">
    <EmptyState :title="`读不到 Agent「${agentId}」`" :hint="(error as Error).message">
      <template #action>
        <el-button type="primary" @click="router.push(backTarget.path)">{{ backTarget.label }}</el-button>
      </template>
    </EmptyState>
  </AppCard>

  <template v-else-if="draft">
    <PageHeader :title="draft.agent.displayName">
      <template #meta>
        <div class="row badges">
          <AppBadge :variant="isHarness ? 'harness' : 'react'">
            {{ agentTypeLabel(draft.agent.agentType) }}
          </AppBadge>
          <AppBadge :variant="statusTone()">{{ statusText() }}</AppBadge>
          <span class="hint mono">v{{ draft.agent.version ?? 1 }}</span>
          <!-- agent-name 降为次要索引：路由、子 agent 引用、channel 兜底、run 记录里出现的都是它 -->
          <span class="hint mono">{{ draft.agent.agentName }}</span>
        </div>
      </template>
      <template #actions>
        <el-button :disabled="!chatPath" @click="router.push(chatPath)">
          去对话
        </el-button>
        <el-button :loading="busy" :disabled="identityProblems.length > 0" @click="saveMutation.mutate()">
          保存草稿
        </el-button>
        <el-button
          type="primary"
          :loading="busy"
          :disabled="identityProblems.length > 0"
          @click="publishMutation.mutate()"
        >
          发布
        </el-button>
        <el-dropdown trigger="click" popper-class="agent-more-menu" @command="handleMoreCommand">
          <el-button :disabled="busy">
            更多
            <el-icon class="el-icon--right"><ArrowDown /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item
                v-for="item in moreLinks"
                :key="item.label"
                :command="`link:${item.to}`"
              >
                {{ item.label }}
              </el-dropdown-item>
              <el-dropdown-item
                divided
                command="reload"
                :disabled="reloadMutation.isPending.value"
              >
                重建实例
              </el-dropdown-item>
              <el-dropdown-item divided command="delete" :disabled="busy" class="is-danger">
                删除
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </template>
    </PageHeader>

    <AppNote v-if="identityProblems.length > 0" tone="warn" class="mb">
      {{ identityProblems.join('；') }}（在「身份」页补上）
    </AppNote>

    <el-tabs v-model="activeTab">
      <!-- ============ 身份 ============ -->
      <el-tab-pane label="身份" name="identity">
        <PaneCard title="基本信息">
          <el-form label-position="top">
            <div class="f2">
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="唯一标识"
                    help="智能体的稳定系统标识，发布后不可修改，也是接口与状态表使用的名称。"
                  />
                </template>
                <el-input :model-value="draft.agent.agentName" disabled class="mono" />
              </el-form-item>
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="类型"
                    help="能力型使用轻量上下文守卫；编排型使用工作区、压缩、记忆和子智能体能力。"
                  />
                </template>
                <el-input :model-value="agentTypeLabel(draft.agent.agentType)" disabled />
              </el-form-item>
            </div>

            <el-form-item>
              <template #label>
                <FieldLabel label="显示名" help="在列表、对话页和其他选择器中展示的名称。" />
              </template>
              <el-input v-model="draft.agent.displayName" placeholder="例如 企微报表助手" />
            </el-form-item>

            <el-form-item>
              <template #label>
                <FieldLabel label="描述" help="说明智能体的业务用途、输入输出和使用边界。" />
              </template>
              <el-input v-model="draft.agent.description" placeholder="请输入说明" />
            </el-form-item>

            <div class="f2">
              <el-form-item>
                <template #label>
                  <FieldLabel label="能力分组" help="用于在智能体列表中按业务域归类。" />
                </template>
                <el-input v-model="draft.agent.category" placeholder="例如 运维 / 企微" />
              </el-form-item>
              <el-form-item>
                <template #label>
                  <FieldLabel label="业务标签" help="用于筛选和检索智能体的业务标签。" />
                </template>
                <el-select
                  v-model="draft.agent.bizTags"
                  multiple
                  collapse-tags
                  :max-collapse-tags="0"
                  collapse-tags-tooltip
                  filterable
                  allow-create
                  default-first-option
                  :reserve-keyword="false"
                  placeholder="回车创建一个标签"
                  style="width: 100%"
                >
                  <el-option v-for="tag in draft.agent.bizTags ?? []" :key="tag" :label="tag" :value="tag" />
                </el-select>
              </el-form-item>
            </div>

            <el-form-item>
              <template #label>
                <FieldLabel
                  label="参与装配"
                  help="停用后该智能体不会出现在可调用列表中，也不能被其他智能体引用。"
                />
              </template>
              <el-switch v-model="draft.agent.enabled" active-text="启用" inactive-text="停用" />
            </el-form-item>
          </el-form>
        </PaneCard>
      </el-tab-pane>

      <!-- ============ 引用 ============ -->
      <el-tab-pane label="引用" name="refs">
        <PaneCard title="引用关系">
          <template v-if="ref0">
            <div class="refs">
              <button
                v-for="group in refGroups"
                :key="group.kind"
                type="button"
                class="refcard"
                @click="activeRefKind = group.kind"
              >
                <span class="refcard__hd">
                  <span class="refcard__ttl">{{ group.title }}</span>
                  <span class="refcard__arw" aria-hidden="true">›</span>
                </span>
                <span class="refcard__main">
                  <b class="refcard__num">{{ group.count }}</b>
                  <span class="refcard__unit">{{ group.count ? '已绑定' : '未绑定' }}</span>
                </span>
              </button>
            </div>

            <AppNote v-if="ref0.knowledges?.length" class="mt" tone="warn">
              存在已废弃的 <b>knowledges</b> 引用，装配时不会生效。
            </AppNote>
          </template>
          <EmptyState v-else title="这条 agent 没有引用行" />
        </PaneCard>
      </el-tab-pane>
      <!-- ============ 运行时 ============ -->
      <el-tab-pane label="运行配置" name="runtime">
        <div class="stack">
          <PaneCard title="模型与迭代">
            <el-form v-if="rt" label-position="top">
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="主模型"
                    help="负责主要推理和工具调用的模型；未设置时使用平台为智能体选择的默认模型。"
                  />
                </template>
                <el-select
                  v-model="rt.modelRef"
                  filterable
                  clearable
                  placeholder="未设置"
                  style="width: 100%"
                >
                  <el-option
                    v-for="item in modelOptionsFor(rt.modelRef)"
                    :key="item.value"
                    :label="item.label"
                    :value="item.value"
                    :disabled="item.disabled"
                  >
                    <span>{{ item.label }}</span>
                    <span class="hint mono" style="float: right">{{ item.note }}</span>
                  </el-option>
                </el-select>
              </el-form-item>
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="上下文策略"
                    help="平台默认使用内置保护策略；自定义覆盖允许单独设置上下文预算和辅助模型。"
                  />
                </template>
                <el-select
                  v-model="rt.contextPolicyMode"
                  style="width: 100%"
                >
                  <el-option v-if="!isHarness" label="关闭" value="OFF" />
                  <el-option label="平台默认" value="DEFAULT" />
                  <el-option label="自定义覆盖" value="CUSTOM" />
                </el-select>
              </el-form-item>
              <AppNote v-if="rt.contextPolicyMode === 'OFF'" tone="warn" class="mt">
                上下文保护已关闭。长会话可能直接超过模型窗口并触发上下文溢出。
              </AppNote>
              <div v-if="contextPolicyIsCustom" id="context-policy-advanced">
                <div class="f2">
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="辅助模型"
                        help="用于上下文压缩和记忆整理；未设置时优先沿用功能专属模型，再回退主模型。"
                      />
                    </template>
                    <el-select
                      v-model="rt.auxiliaryModelRef"
                      filterable
                      clearable
                      placeholder="未设置"
                      style="width: 100%"
                    >
                      <el-option
                        v-for="item in modelOptionsFor(rt.auxiliaryModelRef)"
                        :key="item.value"
                        :label="item.label"
                        :value="item.value"
                        :disabled="item.disabled"
                      >
                        <span>{{ item.label }}</span>
                        <span class="hint mono" style="float: right">{{ item.note }}</span>
                      </el-option>
                    </el-select>
                  </el-form-item>
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="最大上下文长度"
                        help="显式限制单次推理可使用的上下文预算；留空时按模型窗口或平台默认计算。"
                      />
                    </template>
                    <el-input-number
                      v-model="rt.maxContextTokens"
                      :min="1"
                      :step="1000"
                      style="width: 100%"
                    />
                  </el-form-item>
                </div>
                <template v-if="isHarness">
                  <template v-if="mm">
                    <div class="harness-policy-summary mt">
                      <span>上下文压缩：{{ mm.compactionDisabled ? '已禁用' : '已启用' }}</span>
                      <span>工具结果驱逐：{{ mm.evictDisabled ? '已禁用' : '已启用' }}</span>
                      <span>记忆沉淀：{{ memoryFlushModeLabel(mm.memoryFlushMode) }}</span>
                    </div>
                    <div class="row mt">
                      <span class="hint">
                        阈值、提示词、记忆间隔和工具驱逐细节均在完整配置页维护
                      </span>
                      <span class="spacer" />
                      <el-button @click="openHarnessMemoryAdvanced">
                        配置完整上下文与记忆
                      </el-button>
                    </div>
                  </template>
                  <AppNote v-else tone="warn" class="mt">
                    当前还没有记忆配置。先到「上下文与记忆」页启用默认配置，
                    才能保存压缩、记忆和工具结果驱逐参数。
                    <el-button link type="warning" @click="openHarnessMemoryAdvanced">
                      去启用
                    </el-button>
                  </AppNote>
                </template>
              </div>
              <div id="runtime-advanced">
                <div class="f2">
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="兜底模型"
                        help="主模型不可用时用于降级执行；未设置时不自动套用其他模型。"
                      />
                    </template>
                    <el-select
                      v-model="rt.fallbackModelRef"
                      filterable
                      clearable
                      placeholder="未设置"
                      style="width: 100%"
                    >
                      <el-option
                        v-for="item in modelOptionsFor(rt.fallbackModelRef)"
                        :key="item.value"
                        :label="item.label"
                        :value="item.value"
                        :disabled="item.disabled"
                      >
                        <span>{{ item.label }}</span>
                        <span class="hint mono" style="float: right">{{ item.note }}</span>
                      </el-option>
                    </el-select>
                  </el-form-item>
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="最大迭代轮数"
                        help="限制一次任务中推理与工具调用的最大循环轮数。"
                      />
                    </template>
                    <el-input-number v-model="rt.maxIters" :min="1" style="width: 100%" />
                  </el-form-item>
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="最大重试次数"
                        help="模型或执行链路失败后允许重试的次数。"
                      />
                    </template>
                    <el-input-number v-model="rt.maxRetries" :min="0" style="width: 100%" />
                  </el-form-item>
                </div>
              </div>
            </el-form>
          </PaneCard>

          <PaneCard title="状态与记忆">
            <el-form v-if="rt" label-position="top">
              <div class="f2">
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="状态存储"
                      help="开启后会话上下文会持久化到数据库，多轮对话因此能够延续。"
                    />
                  </template>
                  <!-- 下拉：这一列只判非空，手输字符串没有意义（见 lib/stateStore.ts 的说明） -->
                  <el-select v-model="rt.stateStore" style="width: 100%">
                    <el-option
                      v-for="item in STATE_STORE_OPTIONS"
                      :key="item.value"
                      :label="item.label"
                      :value="item.value"
                    />
                  </el-select>
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="默认会话标识"
                      help="未显式传入会话标识时使用该值；留空由运行链路生成。"
                    />
                  </template>
                  <el-input v-model="rt.defaultSessionId" class="mono" />
                </el-form-item>
              </div>
              <div v-if="!isHarness">
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="冲突处理"
                      help="状态写入发生冲突时的处理方式，仅适用于能力型智能体。"
                    />
                  </template>
                  <el-select v-model="rt.conflictPolicy" clearable placeholder="未设置" style="width: 100%">
                    <el-option label="覆盖现有状态" value="OVERWRITE" />
                    <el-option label="冲突时失败" value="FAIL" />
                    <el-option label="追加并合并" value="APPEND_MERGE" />
                  </el-select>
                </el-form-item>
              </div>
            </el-form>
          </PaneCard>

          <!-- REACT 专有的技能策略：三项同住 md_agent_runtime，所以放在这一页 -->
          <PaneCard v-if="!isHarness" title="技能策略">
            <div v-if="rt" class="toggles">
              <div v-for="item in reactOnlySkillToggles" :key="item.key" class="toggles__row">
                <div class="toggles__lb">
                  <span class="toggles__label">
                    {{ item.label }}
                    <FieldHelp :label="item.label" :content="item.description" />
                  </span>
                </div>
                <TriStateSelect
                  :model-value="toggleValue(rt, item.key)"
                  @update:model-value="(value) => setToggle(rt, item.key, value)"
                />
              </div>
              <div class="toggles__row">
                <div class="toggles__lb">
                  <span class="toggles__label">
                    技能执行目录
                    <FieldHelp
                      label="技能执行目录"
                      content="技能代码执行时使用的相对工作目录"
                    />
                  </span>
                </div>
                <el-input v-model="rt.skillWorkDir" class="mono" placeholder="默认目录" />
              </div>
            </div>
          </PaneCard>

          <PaneCard title="行为开关">
            <div v-if="rt" class="toggles">
              <div v-for="item in runtimeToggles" :key="item.key" class="toggles__row">
                <div class="toggles__lb">
                  <span class="toggles__label">
                    {{ item.label }}
                    <FieldHelp :label="item.label" :content="item.description" />
                  </span>
                </div>
                <TriStateSelect
                  :model-value="toggleValue(rt, item.key)"
                  @update:model-value="(value) => setToggle(rt, item.key, value)"
                />
              </div>
            </div>
          </PaneCard>

        </div>
      </el-tab-pane>

      <!-- ============ 运行期权限 ============ -->
      <el-tab-pane label="运行期权限" name="permissions">
        <div class="stack">
          <PaneCard title="权限模式">
            <el-form v-if="rt" label-position="top">
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="未命中规则时的默认行为"
                    help="当工具调用没有命中任何显式权限规则时采用的处理方式。规则按拒绝、询问、工具自身校验、允许、默认模式依次生效；兼容现有行为不会绕过显式拒绝。"
                  />
                </template>
                <el-select v-model="rt.permissionMode" style="width: 100%">
                  <el-option label="兼容现有行为" value="BYPASS" />
                  <el-option label="未命中规则时询问" value="DEFAULT" />
                  <el-option label="无法询问时拒绝" value="DONT_ASK" />
                  <el-option label="探索模式" value="EXPLORE" />
                  <el-option label="编辑模式" value="ACCEPT_EDITS" />
                </el-select>
              </el-form-item>
            </el-form>
          </PaneCard>

          <PaneCard
            title="有效工具与命中规则"
            :right="`${permissionToolCount} 个工具 · ${permissionRuleCount} 条命中`"
          >
            <div class="row mb">
              <span class="hint">预览基于已保存的智能体配置编译，不执行任何工具。</span>
              <span class="spacer" />
              <router-link class="rules-link" to="/permission-rules">维护权限规则</router-link>
            </div>
            <div v-if="permissionLoading" class="loading">加载权限预览…</div>
            <AppNote v-else-if="permissionError" tone="warn">
              {{ (permissionError as Error).message }}
            </AppNote>
            <EmptyState
              v-else-if="(permissionPreview?.tools?.length ?? 0) === 0"
              title="当前没有有效工具"
              hint="请先给智能体绑定直接工具或工具组。"
            />
            <div v-else class="permission-tools">
              <div
                v-for="tool in permissionPreview?.tools ?? []"
                :key="tool.toolName"
                class="permission-tool"
              >
                <div class="permission-tool__hd">
                  <span class="mono strong">{{ tool.toolName }}</span>
                  <span class="hint mono">{{ tool.beanName }}</span>
                  <span class="spacer" />
                  <AppBadge :variant="tool.directlyBound ? 'ok' : 'external'">
                    {{ tool.directlyBound ? '直接绑定' : '工具组成员' }}
                  </AppBadge>
                </div>
                <div v-if="tool.toolGroups.length" class="permission-tool__groups">
                  <span v-for="group in tool.toolGroups" :key="group" class="tag-chip mono">
                    {{ group }}
                  </span>
                </div>
                <p v-if="tool.matchingRules.length === 0" class="hint">
                  没有命中规则，使用 {{ permissionModeLabel(rt?.permissionMode) }}。
                </p>
                <div v-else class="permission-rules">
                  <div
                    v-for="rule in tool.matchingRules"
                    :key="rule.ruleKey"
                    class="permission-rule"
                  >
                    <div class="permission-rule__main">
                      <b>{{ rule.displayName }}</b>
                      <span class="mono muted">{{ rule.ruleKey }}</span>
                      <span class="hint">
                        来源：{{ rule.matchSource }}
                        <template v-if="rule.ruleContent">
                          · 参数匹配 {{ rule.ruleContent }}
                        </template>
                        <template v-if="rule.behavior === 'ASK'">
                          · 确认人 {{ rule.approvalMode === 'ADMIN' ? '管理员' : '本人' }}
                        </template>
                      </span>
                    </div>
                    <AppBadge :variant="permissionBehaviorTone(rule.behavior)">
                      {{ permissionBehaviorLabel(rule.behavior) }}
                    </AppBadge>
                  </div>
                </div>
              </div>
            </div>
          </PaneCard>
        </div>
      </el-tab-pane>

      <!-- ============ 上下文与记忆（HARNESS） ============ -->
      <el-tab-pane v-if="isHarness" label="上下文与记忆" name="memory">
        <div class="stack">
          <PaneCard v-if="!contextPolicyIsCustom" title="上下文与记忆">
            <AppNote>
              当前使用平台默认上下文策略。压缩、记忆写入和工具结果驱逐参数均由平台管理，
              已有自定义值保留但不会生效。
            </AppNote>
            <el-button type="primary" @click="enableContextCustomMode">
              切换为自定义覆盖
            </el-button>
          </PaneCard>

          <template v-if="contextPolicyIsCustom">
          <PaneCard v-if="!mm" title="上下文与记忆配置">
            <AppNote>
              当前智能体还没有长期记忆配置。启用后将创建一份平台默认配置：
              保留上下文压缩与工具结果驱逐，并按 10 分钟间隔写入长期记忆。
            </AppNote>
            <el-button type="primary" @click="enableHarnessMemoryConfig">启用默认配置</el-button>
          </PaneCard>

          <PaneCard v-if="mm" id="memory-advanced" title="上下文压缩">
            <el-form v-if="mm" label-position="top">
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="禁用上下文压缩"
                    help="开启后不再生成摘要式压缩；消息达到预算时仍可能触发其他裁剪。"
                  />
                </template>
                <el-switch v-model="mm.compactionDisabled" />
              </el-form-item>
              <div class="f3">
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="触发轮数"
                      help="消息轮数达到该值时触发上下文压缩。"
                    />
                  </template>
                  <el-input-number v-model="mm.triggerMessages" :min="1" style="width: 100%" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="触发上下文量"
                      help="上下文规模达到该值时触发压缩，单位为模型上下文单位。"
                    />
                  </template>
                  <el-input-number v-model="mm.triggerTokens" :min="1" :step="1000" style="width: 100%" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="预留上下文量"
                      help="为模型输出和后续步骤预留的上下文空间。"
                    />
                  </template>
                  <el-input-number v-model="mm.reserved" :min="0" style="width: 100%" />
                </el-form-item>
              </div>
              <div class="f3">
                <el-form-item>
                  <template #label>
                    <FieldLabel label="保留轮数" help="压缩后至少保留的最近消息轮数。" />
                  </template>
                  <el-input-number v-model="mm.keepMessages" :min="0" style="width: 100%" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel label="保留上下文量" help="压缩后至少保留的上下文规模。" />
                  </template>
                  <el-input-number v-model="mm.keepTokens" :min="0" style="width: 100%" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel label="压缩模型" help="生成历史摘要时使用的模型。" />
                  </template>
                  <el-select
                    v-model="mm.compactionModelRef"
                    filterable
                    clearable
                    placeholder="未设置"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="item in modelOptionsFor(mm.compactionModelRef)"
                      :key="item.value"
                      :label="item.label"
                      :value="item.value"
                      :disabled="item.disabled"
                    >
                      <span>{{ item.label }}</span>
                      <span class="hint mono" style="float: right">{{ item.note }}</span>
                    </el-option>
                  </el-select>
                </el-form-item>
              </div>
              <div class="f3">
                <el-form-item>
                  <template #label>
                    <FieldLabel label="最小保留上下文量" help="动态保留预算允许的下限。" />
                  </template>
                  <el-input-number v-model="mm.keepTokensMin" :min="0" style="width: 100%" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel label="最大保留上下文量" help="动态保留预算允许的上限。" />
                  </template>
                  <el-input-number v-model="mm.keepTokensMax" :min="0" style="width: 100%" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="上下文保留比例"
                      help="按总上下文预算计算保留量时使用的比例。"
                    />
                  </template>
                  <el-input-number
                    v-model="mm.keepTokensRatio"
                    :min="0"
                    :max="1"
                    :step="0.05"
                    :precision="3"
                    style="width: 100%"
                  />
                </el-form-item>
              </div>
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="压缩摘要提示词"
                    help="要求模型总结历史消息时使用的提示词。"
                  />
                </template>
                <el-input v-model="mm.summaryPrompt" type="textarea" :rows="4" resize="vertical" />
              </el-form-item>
              <div class="toggles">
                <div v-for="item in compactionToggles" :key="item.key" class="toggles__row">
                  <div class="toggles__lb">
                    <span class="toggles__label">
                      {{ item.label }}
                      <FieldHelp :label="item.label" :content="item.description" />
                    </span>
                  </div>
                  <TriStateSelect
                    :model-value="toggleValue(mm, item.key)"
                    @update:model-value="(value) => setToggle(mm, item.key, value)"
                  />
                </div>
              </div>
            </el-form>
          </PaneCard>

          <PaneCard v-if="mm" title="长期记忆">
            <el-form v-if="mm" label-position="top">
              <div class="f2">
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="记忆模型"
                      help="用于整理、归纳和写入长期记忆的模型；未设置时回退辅助模型或主模型。"
                    />
                  </template>
                  <el-select
                    v-model="mm.memoryModelRef"
                    filterable
                    clearable
                    placeholder="未设置"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="item in modelOptionsFor(mm.memoryModelRef)"
                      :key="item.value"
                      :label="item.label"
                      :value="item.value"
                      :disabled="item.disabled"
                    >
                      <span>{{ item.label }}</span>
                      <span class="hint mono" style="float: right">{{ item.note }}</span>
                    </el-option>
                  </el-select>
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="整理最大上下文量"
                      help="单次记忆整理允许读取的上下文上限，避免整理请求本身超出模型窗口。"
                    />
                  </template>
                  <el-input-number v-model="mm.consolidationMaxTokens" :min="0" :step="500" style="width: 100%" />
                </el-form-item>
              </div>
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="记忆整理提示词"
                    help="要求模型合并、去重并归纳已有长期记忆时使用的提示词。"
                  />
                </template>
                <el-input v-model="mm.consolidationPrompt" type="textarea" :rows="3" resize="vertical" />
              </el-form-item>
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="记忆写入提示词"
                    help="从当前会话中提取值得写入长期记忆的信息时使用的提示词。"
                  />
                </template>
                <el-input v-model="mm.flushPrompt" type="textarea" :rows="3" resize="vertical" />
              </el-form-item>
              <div class="f3">
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="整理最小间隔（毫秒）"
                      help="两次记忆整理之间至少等待的时间，避免短时间内重复整理。"
                    />
                  </template>
                  <el-input-number v-model="mm.consolidationMinGapMs" :min="0" :step="1000" style="width: 100%" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="日文件保留天数"
                      help="按天生成的记忆文件保留时长；超过该天数的文件可以清理。"
                    />
                  </template>
                  <el-input-number v-model="mm.dailyFileRetentionDays" :min="0" style="width: 100%" />
                </el-form-item>
              </div>
              <div class="f2">
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="记忆沉淀模式"
                      help="控制长期记忆何时写入：每次调用、按间隔节流，或仅在压缩前写入。"
                    />
                  </template>
                  <el-select v-model="mm.memoryFlushMode" clearable placeholder="未设置" style="width: 100%">
                    <el-option label="每次调用" value="ALWAYS" />
                    <el-option label="按间隔节流" value="THROTTLED" />
                    <el-option label="仅压缩前" value="COMPACTION_ONLY" />
                  </el-select>
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="记忆节流间隔"
                      help="按间隔节流模式下，两次记忆写入之间至少间隔的毫秒数。"
                    />
                  </template>
                  <el-input-number
                    v-model="mm.memoryFlushIntervalMs"
                    :min="1"
                    :step="60000"
                    style="width: 100%"
                  />
                </el-form-item>
              </div>
              <div class="row mt">
                <span class="hint">已配置 {{ contextAdvancedCount }} 组高级规则</span>
                <span class="spacer" />
                <el-button @click="advancedContextOpen = true">高级上下文规则</el-button>
              </div>
              <AppNote v-if="mm.flushTrigger" tone="warn" class="mt">
                当前智能体还保留旧版记忆写入触发配置，它会优先于上面的简化模式。
                <el-button link type="warning" @click="mm.flushTrigger = null">清除旧版覆盖</el-button>
              </AppNote>
            </el-form>
          </PaneCard>

          <PaneCard v-if="mm" title="工具结果驱逐">
            <el-form v-if="mm" label-position="top">
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="禁用工具结果转存"
                    help="开启后不再把过大的工具结果转存到工作区，只在上下文中保留结果摘要。"
                  />
                </template>
                <el-switch v-model="mm.evictDisabled" />
              </el-form-item>
              <div class="f2">
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="单条结果最大字符数"
                      help="单条工具结果超过该字符数时，触发转存或截断保护。"
                    />
                  </template>
                  <el-input-number v-model="mm.evictMaxResultChars" :min="0" :step="1000" style="width: 100%" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="预览保留字符数"
                      help="工具结果转存后，仍在上下文中保留的原文预览长度。"
                    />
                  </template>
                  <el-input-number v-model="mm.evictPreviewChars" :min="0" :step="100" style="width: 100%" />
                </el-form-item>
              </div>
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="结果转存路径"
                    help="大型工具结果转存到工作区时使用的相对目录；留空使用平台默认目录。"
                  />
                </template>
                <el-input v-model="mm.evictPath" class="mono" placeholder="可选" />
              </el-form-item>
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="豁免工具"
                    help="这些工具返回的结果始终保留完整内容，不参与自动转存或驱逐。"
                  />
                </template>
                <el-select
                  v-model="mm.evictExcludedTools"
                  multiple
                  collapse-tags
                  :max-collapse-tags="0"
                  collapse-tags-tooltip
                  filterable
                  allow-create
                  default-first-option
                  :reserve-keyword="false"
                  placeholder="回车添加工具名"
                  style="width: 100%"
                >
                  <el-option
                    v-for="item in mm.evictExcludedTools ?? []"
                    :key="item"
                    :label="item"
                    :value="item"
                  />
                </el-select>
              </el-form-item>
            </el-form>
          </PaneCard>
          </template>
        </div>
      </el-tab-pane>
      <!-- ============ 工作区（HARNESS） ============ -->
      <el-tab-pane v-if="isHarness" label="工作区" name="workspace">
        <div class="stack workspace-config">
          <PaneCard title="工作区与上下文">
            <el-form v-if="ws" label-position="top">
              <div class="form-2col">
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="工作区路径"
                      help="智能体读写文件时使用的相对工作目录；实际根目录由平台统一管理。"
                    />
                  </template>
                  <el-input v-model="ws.workspacePath" class="mono" placeholder="例如 workwx_batch_agent" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="运行标识"
                      help="编排运行时使用的稳定标识，通常与工作区目录和会话状态表关联。"
                    />
                  </template>
                  <el-input v-model="ws.harnessAgentId" class="mono" placeholder="agent-name" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="Sandbox 隔离范围"
                      help="空值跟随平台全局配置。SESSION 每会话独立；USER 同用户顺序复用；AGENT 同 Agent 跨用户复用；GLOBAL 全局复用。共享工作区子 Agent 始终复用父调用的当前沙箱。"
                    />
                  </template>
                  <el-select
                    v-model="ws.isolationScope"
                    clearable
                    placeholder="跟随全局配置"
                    style="width: 100%"
                  >
                    <el-option label="SESSION · 每会话独立（推荐）" value="SESSION" />
                    <el-option label="USER · 同用户顺序复用" value="USER" />
                    <el-option label="AGENT · 同 Agent 顺序复用" value="AGENT" />
                    <el-option label="GLOBAL · 全局共享（谨慎）" value="GLOBAL" />
                  </el-select>
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="计划文件目录"
                      help="计划模式生成和执行计划文件时使用的相对目录。"
                    />
                  </template>
                  <el-input v-model="ws.planFileDirectory" class="mono" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="额外注入上下文的文件"
                      help="每次运行前自动读取并注入模型上下文的补充文件，使用工作区相对路径。"
                    />
                  </template>
                  <el-select
                    v-model="ws.additionalContextFiles"
                    multiple
                    collapse-tags
                    :max-collapse-tags="0"
                    collapse-tags-tooltip
                    filterable
                    allow-create
                    default-first-option
                    :reserve-keyword="false"
                    placeholder="回车添加相对路径"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="item in ws.additionalContextFiles ?? []"
                      :key="item"
                      :label="item"
                      :value="item"
                    />
                  </el-select>
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="环境描述"
                      help="告诉智能体当前工作区、系统和业务环境的背景说明。"
                    />
                  </template>
                  <el-input v-model="ws.environment" type="textarea" :rows="3" resize="vertical" />
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="环境记忆"
                      help="跨会话保留的环境知识和操作经验，会作为工作区上下文提供给智能体。"
                    />
                  </template>
                  <el-input
                    v-model="ws.environmentMemory"
                    type="textarea"
                    :rows="3"
                    resize="vertical"
                  />
                </el-form-item>
              </div>
            </el-form>
          </PaneCard>

          <PaneCard title="技能范围">
            <el-form v-if="ws" label-position="top">
              <div class="form-2col">
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="启用技能"
                      help="明确允许该智能体使用的技能列表；留空时由平台默认范围决定。"
                    />
                  </template>
                  <el-select
                    v-model="ws.enableSkills"
                    multiple
                    collapse-tags
                    :max-collapse-tags="0"
                    collapse-tags-tooltip
                    filterable
                    clearable
                    placeholder="可选"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="item in skills ?? []"
                      :key="item.skillName"
                      :label="item.displayName || item.skillName"
                      :value="item.skillName"
                    />
                  </el-select>
                </el-form-item>
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="屏蔽技能"
                      help="即使技能在默认范围内，也不会加载给该智能体。"
                    />
                  </template>
                  <el-select
                    v-model="ws.disableSkills"
                    multiple
                    collapse-tags
                    :max-collapse-tags="0"
                    collapse-tags-tooltip
                    filterable
                    clearable
                    placeholder="可选"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="item in skills ?? []"
                      :key="item.skillName"
                      :label="item.displayName || item.skillName"
                      :value="item.skillName"
                    />
                  </el-select>
                </el-form-item>
              </div>
            </el-form>
          </PaneCard>

          <PaneCard title="技能管理">
            <div v-if="ws" class="workspace-skill-manage">
              <div class="workspace-option-row workspace-option-row--single">
                <div class="workspace-option-copy">
                  <span class="workspace-option-label">
                    技能管理工具
                    <FieldHelp
                      label="技能管理工具"
                      content="允许智能体通过工具创建、整理和维护技能。"
                    />
                  </span>
                  <p>允许智能体通过工具创建、整理和维护技能。</p>
                </div>
                <div class="workspace-option-control">
                  <TriStateSelect
                    :model-value="toggleValue(ws, 'skillManageToolEnabled')"
                    @update:model-value="(value) => setToggle(ws, 'skillManageToolEnabled', value)"
                  />
                </div>
              </div>
              <el-form label-position="top">
                <div class="form-2col">
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="自动晋升草稿"
                        help="允许智能体把符合条件的技能草稿自动移动到正式技能目录。"
                      />
                    </template>
                    <div class="workspace-inline-select">
                      <TriStateSelect
                        :model-value="skillManageTriState('autoPromote')"
                        @update:model-value="(value) => setSkillManageTriState('autoPromote', value)"
                      />
                    </div>
                  </el-form-item>
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="安全扫描"
                        help="技能草稿晋升前检查代码与配置风险；开启后会阻断未通过扫描的技能。"
                      />
                    </template>
                    <div class="workspace-inline-select">
                      <TriStateSelect
                        :model-value="skillManageTriState('securityScan')"
                        @update:model-value="(value) => setSkillManageTriState('securityScan', value)"
                      />
                    </div>
                  </el-form-item>
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="草稿目录"
                        help="智能体创建但尚未晋升的技能文件所在目录，使用工作区相对路径。"
                      />
                    </template>
                    <el-input
                      :model-value="skillManageText('draftsDir')"
                      class="mono"
                      placeholder="例如 skills/drafts"
                      @update:model-value="(value: string) => setSkillManageText('draftsDir', value)"
                    />
                  </el-form-item>
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="正式目录"
                        help="已发布、可被智能体加载的技能文件所在目录，使用工作区相对路径。"
                      />
                    </template>
                    <el-input
                      :model-value="skillManageText('mainDir')"
                      class="mono"
                      placeholder="例如 skills"
                      @update:model-value="(value: string) => setSkillManageText('mainDir', value)"
                    />
                  </el-form-item>
                </div>
              </el-form>
            </div>
          </PaneCard>

          <section v-if="ws" class="workspace-capabilities">
            <h2>能力开关</h2>
            <div class="stack">
            <PaneCard
              v-for="group in workspaceToggleGroups"
              :key="group.key"
              :title="group.title"
            >
              <p class="workspace-scope-desc">{{ group.description }}</p>
              <div class="workspace-option-list">
                <div
                  v-for="item in group.items"
                  :key="item.key"
                  class="workspace-option-row"
                >
                  <div class="workspace-option-copy">
                    <span class="workspace-option-label">
                      {{ item.label }}
                      <FieldHelp :label="item.label" :content="item.description" />
                    </span>
                    <p>{{ item.description }}</p>
                  </div>
                  <div class="workspace-option-control">
                    <TriStateSelect
                      :model-value="toggleValue(ws, item.key)"
                      @update:model-value="(value) => setToggle(ws, item.key, value)"
                    />
                  </div>
                </div>
              </div>

              <el-form
                v-if="group.key === 'subagents'"
                label-position="top"
                class="workspace-extra-field"
              >
                <el-form-item>
                  <template #label>
                    <FieldLabel
                      label="子智能体同步超时（秒）"
                      help="等待子智能体同步返回的最长时间；留空时使用平台默认值，仅在强制同步执行开启时生效。"
                    />
                  </template>
                  <div class="workspace-number-control">
                    <el-input-number
                      v-model="ws.subagentSyncTimeoutSeconds"
                      :min="1"
                      :max="600"
                      :step="10"
                      controls-position="right"
                      placeholder="30"
                    />
                  </div>
                </el-form-item>
              </el-form>
            </PaneCard>
            </div>
          </section>
        </div>
      </el-tab-pane>

      <!-- ============ 子 Agent（HARNESS） ============ -->
      <el-tab-pane v-if="isHarness" label="子智能体" name="subagents">
        <PaneCard title="子智能体管理" :right="`${draft.subAgents?.length ?? 0} 个`">
          <div v-if="(draft.subAgents?.length ?? 0) > 0" class="subagent-toolbar">
            <el-button type="primary" @click="openCreateSubAgent">+ 新增子智能体</el-button>
          </div>

          <EmptyState
            v-else
            title="尚未添加子智能体"
            hint="添加子智能体后，主智能体可以按职责将任务派发给它们。"
          >
            <template #action>
              <el-button type="primary" @click="openCreateSubAgent">+ 新增子智能体</el-button>
            </template>
          </EmptyState>

          <div v-if="(draft.subAgents?.length ?? 0) > 0" class="subagent-grid">
            <article
              v-for="(row, index) in draft.subAgents ?? []"
              :key="row.id ?? `${row.subName}-${index}`"
              class="subagent-card"
            >
              <button
                type="button"
                class="subagent-card__main"
                :aria-label="`编辑子智能体 ${subAgentDisplayName(row)}`"
                @click="openEditSubAgent(index)"
              >
                <span class="ordnum">{{ index + 1 }}</span>
                <span class="subagent-card__copy">
                  <strong>{{ subAgentDisplayName(row) }}</strong>
                  <span>{{ subAgentDescription(row) }}</span>
                </span>
              </button>

              <div class="subagent-card__ft">
                <div class="subagent-card__meta">
                  <span
                    v-for="label in subAgentCardMeta(row)"
                    :key="label"
                    class="tag-chip"
                  >
                    {{ label }}
                  </span>
                </div>
                <div class="subagent-card__actions">
                  <el-button
                    text
                    circle
                    :disabled="index === 0"
                    :aria-label="`上移 ${subAgentDisplayName(row)}`"
                    title="上移"
                    @click="moveSubAgent(index, -1)"
                  >
                    <el-icon aria-hidden="true"><ArrowUp /></el-icon>
                  </el-button>
                  <el-button
                    text
                    circle
                    :disabled="index === (draft.subAgents?.length ?? 0) - 1"
                    :aria-label="`下移 ${subAgentDisplayName(row)}`"
                    title="下移"
                    @click="moveSubAgent(index, 1)"
                  >
                    <el-icon aria-hidden="true"><ArrowDown /></el-icon>
                  </el-button>
                  <el-button link type="primary" @click="openEditSubAgent(index)">编辑</el-button>
                  <el-button link type="danger" @click="removeSubAgent(index)">删除</el-button>
                </div>
              </div>
            </article>
          </div>
        </PaneCard>
      </el-tab-pane>

      <!-- ============ 版本 ============ -->
      <el-tab-pane label="版本" name="versions">
        <PaneCard title="版本历史">
          <el-input v-model="changeNote" placeholder="变更说明" class="mb" />
          <VersionsPanel
            :versions="versions ?? []"
            :loading="versionsLoading"
            :published-version="draft.agent.publishedVersion"
            @rollback="confirmRollback"
          />
        </PaneCard>
      </el-tab-pane>
    </el-tabs>

    <el-dialog
      v-model="refDialogOpen"
      :title="activeRefGroup ? `绑定 · ${activeRefGroup.title}` : '绑定'"
      width="560px"
      :close-on-click-modal="false"
    >
      <el-form v-if="activeRefGroup" label-position="top">
        <el-form-item>
          <template #label>
            <FieldLabel
              :label="activeRefGroup.title"
              :help="REF_GROUP_HELP[activeRefGroup.kind]"
            />
          </template>
          <el-select
            v-if="activeRefKind === 'prompt'"
            v-model="activePromptKey"
            filterable
            clearable
            placeholder="不引用"
            style="width: 100%"
          >
            <el-option
              v-for="item in activeRefOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
              :disabled="item.disabled"
            >
              <span class="row">
                <span>{{ item.label }}</span>
                <span class="spacer" />
                <span v-if="item.note" class="hint mono">{{ item.note }}</span>
              </span>
            </el-option>
          </el-select>
          <el-select
            v-else
            v-model="activeRefValues"
            multiple
            collapse-tags
            :max-collapse-tags="0"
            collapse-tags-tooltip
            filterable
            clearable
            placeholder="不绑定"
            style="width: 100%"
          >
            <el-option
              v-for="item in activeRefOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
              :disabled="item.disabled"
            >
              <span class="row">
                <span>{{ item.label }}</span>
                <span class="spacer" />
                <span v-if="item.note" class="hint mono">{{ item.note }}</span>
              </span>
            </el-option>
          </el-select>
        </el-form-item>
      </el-form>

      <template #footer>
        <div class="refdlg__ft">
          <router-link v-if="activeRefGroup" class="lk" :to="activeRefGroup.link">去维护</router-link>
          <span class="spacer" />
          <el-button type="primary" @click="refDialogOpen = false">完成</el-button>
        </div>
      </template>
    </el-dialog>

    <HarnessContextAdvancedDialog
      v-if="mm"
      v-model="advancedContextOpen"
      :truncate-args="mm.truncateArgs"
      :prune="mm.prune"
      @save="applyContextAdvanced"
    />

    <el-dialog
      v-model="subAgentDialogOpen"
      :title="subAgentDialogTitle"
      width="820px"
      destroy-on-close
      append-to-body
    >
      <div v-if="subAgentDraft" class="subagent-dialog__body">
      <el-form label-position="top">
        <section class="form-section form-section--first">
          <div class="form-section__hd"><h3>基本信息</h3></div>
          <el-form-item required>
            <template #label>
              <FieldLabel
                label="子智能体"
                help="选择已创建的智能体；同一子智能体不能重复添加。"
              />
            </template>
            <el-select
              v-model="subAgentDraft.subName"
              filterable
              placeholder="请选择子智能体"
            >
              <el-option
                v-for="item in subAgentDialogOptions"
                :key="item.name"
                :label="item.displayName"
                :value="item.name"
                :disabled="item.disabled"
              >
                <span class="subagent-option">
                  <span>{{ item.displayName }}</span>
                  <span class="subagent-option__type">{{ item.typeLabel }}</span>
                </span>
              </el-option>
            </el-select>
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel
                label="派发职责说明"
                help="告诉主智能体在什么场景下调用该子智能体，以及它负责完成什么任务。"
              />
            </template>
            <el-input
              v-model="subAgentDraft.subDescription"
              type="textarea"
              :rows="2"
              resize="vertical"
              placeholder="说明主智能体何时调用它，以及它负责完成什么任务"
            />
          </el-form-item>
        </section>

        <section class="form-section">
          <div class="form-section__hd"><h3>执行策略</h3></div>
          <div class="form-2col">
            <el-form-item>
              <template #label>
                <FieldLabel
                  label="工作区模式"
                  help="子智能体使用独立工作区，还是与父智能体共享同一个工作区。"
                />
              </template>
              <el-select v-model="subAgentDraft.workspaceMode" clearable placeholder="未设置">
                <el-option label="独立工作区" value="ISOLATED" />
                <el-option label="共享工作区" value="SHARED" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <template #label>
                <FieldLabel
                  label="运行模式"
                  help="限定该子智能体出现在主智能体、子智能体或全部运行场景。"
                />
              </template>
              <el-select v-model="subAgentDraft.mode" clearable placeholder="未设置">
                <el-option label="主智能体" value="PRIMARY" />
                <el-option label="子智能体" value="SUBAGENT" />
                <el-option label="全部" value="ALL" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <template #label>
                <FieldLabel
                  label="最大迭代"
                  help="该子智能体一次任务允许执行的最大推理与工具调用轮数。"
                />
              </template>
              <el-input-number v-model="subAgentDraft.maxIters" :min="1" />
            </el-form-item>
            <el-form-item>
              <template #label>
                <FieldLabel
                  label="模型"
                  help="该子智能体单独使用的模型；留空时沿用父智能体或平台默认模型。"
                />
              </template>
              <el-select
                v-model="subAgentDraft.modelRef"
                filterable
                clearable
                placeholder="未设置"
              >
                <el-option
                  v-for="item in modelOptionsFor(subAgentDraft.modelRef)"
                  :key="item.value"
                  :label="item.label"
                  :value="item.value"
                  :disabled="item.disabled"
                />
              </el-select>
            </el-form-item>
          </div>
        </section>

        <section class="form-section">
          <div class="form-section__hd"><h3>模型参数</h3></div>
          <div class="form-2col">
            <el-form-item>
              <template #label>
                <FieldLabel
                  label="随机性"
                  help="控制模型输出的随机程度；数值越高，回答越发散。"
                />
              </template>
              <el-input-number
                v-model="subAgentDraft.temperature"
                :min="0"
                :max="2"
                :step="0.1"
                :precision="2"
              />
            </el-form-item>
            <el-form-item>
              <template #label>
                <FieldLabel
                  label="采样范围"
                  help="控制候选词元采样的范围；数值越低，输出越集中。"
                />
              </template>
              <el-input-number
                v-model="subAgentDraft.topP"
                :min="0"
                :max="1"
                :step="0.05"
                :precision="2"
              />
            </el-form-item>
          </div>
        </section>

        <section class="form-section">
          <div class="form-section__hd"><h3>工具与指令</h3></div>
          <div class="form-2col">
            <el-form-item>
              <template #label>
                <FieldLabel
                  label="工具"
                  help="仅允许该子智能体使用的工具范围；留空时继承主智能体的可用工具。"
                />
              </template>
              <el-select
                v-model="subAgentDraft.tools"
                multiple
                collapse-tags
                :max-collapse-tags="0"
                collapse-tags-tooltip
                filterable
                clearable
              >
                <el-option
                  v-for="item in tools ?? []"
                  :key="item.beanName"
                  :label="item.name"
                  :value="item.beanName"
                />
              </el-select>
            </el-form-item>
            <el-form-item>
              <template #label>
                <FieldLabel label="技能" help="仅允许该子智能体加载和使用的技能范围。" />
              </template>
              <el-select
                v-model="subAgentDraft.skills"
                multiple
                collapse-tags
                :max-collapse-tags="0"
                collapse-tags-tooltip
                filterable
                clearable
              >
                <el-option
                  v-for="item in skills ?? []"
                  :key="item.skillName"
                  :label="item.displayName || '未命名技能'"
                  :value="item.skillName"
                />
              </el-select>
            </el-form-item>
          </div>
          <el-form-item>
            <template #label>
              <FieldLabel
                label="内联指令正文"
                help="直接写入该子智能体声明中的系统指令，不再引用外部指令文件。"
              />
            </template>
            <el-input
              v-model="subAgentDraft.inlineAgentsBody"
              type="textarea"
              :rows="6"
              resize="vertical"
            />
          </el-form-item>
        </section>
      </el-form>
      </div>
      <template #footer>
        <el-button @click="subAgentDialogOpen = false">取消</el-button>
        <el-button type="primary" :disabled="!canSaveSubAgent" @click="saveSubAgentDraft">
          保存
        </el-button>
      </template>
    </el-dialog>
  </template>
</template>

<style scoped>
.breadcrumb {
  margin-bottom: var(--s4);
}
.badges {
  margin-top: 6px;
}
.refs {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(148px, 1fr));
  gap: var(--s3);
}
.refcard {
  display: flex;
  flex-direction: column;
  gap: var(--s4);
  min-height: 104px;
  padding: var(--s4);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--dur) var(--ease), background-color var(--dur) var(--ease),
    box-shadow var(--dur) var(--ease), transform var(--dur) var(--ease);
}
.refcard:hover {
  border-color: var(--pri-line);
  background: var(--panel-soft);
  box-shadow: var(--sh-card-hover);
  transform: translateY(-1px);
}
.refcard:focus-visible {
  outline: 2px solid var(--pri-line);
  outline-offset: 2px;
}
.refcard__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.refcard__ttl {
  color: var(--t2);
  font-size: 13.5px;
  font-weight: 600;
}
.refcard__arw {
  margin-left: auto;
  color: var(--t3);
  font-size: 18px;
  line-height: 1;
  transition: color var(--dur) var(--ease), transform var(--dur) var(--ease);
}
.refcard:hover .refcard__arw {
  color: var(--pri-ink);
  transform: translateX(2px);
}
.refcard__main {
  display: flex;
  align-items: baseline;
  gap: var(--s2);
}
.refcard__num {
  color: var(--t1);
  font-size: 26px;
  font-weight: 650;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.refcard__unit {
  color: var(--t3);
  font-size: 13px;
}
.refdlg__ft {
  display: flex;
  align-items: center;
  gap: var(--s3);
}
.f2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 var(--s4);
}
.f3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0 var(--s4);
}
.workspace-skill-manage .workspace-option-row--single {
  margin-bottom: var(--s5);
}
.workspace-scope-desc {
  margin: 0 0 var(--s4);
  color: var(--t3);
  font-size: 13px;
  line-height: 1.65;
}
.workspace-option-list {
  display: flex;
  flex-direction: column;
}
.workspace-option-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 120px;
  align-items: center;
  gap: var(--s6);
  min-width: 0;
  padding: var(--s4) 0;
  border-top: 1px solid var(--bd-soft);
}
.workspace-option-row:first-child {
  padding-top: 0;
  border-top: 0;
}
.workspace-option-row:last-child {
  padding-bottom: 0;
}
.workspace-option-row--single {
  padding: 0;
  border-top: 0;
}
.workspace-option-copy {
  min-width: 0;
}
.workspace-option-label {
  display: inline-flex;
  align-items: center;
  color: var(--t1);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
}
.workspace-option-copy p {
  margin: 4px 0 0;
  overflow-wrap: anywhere;
  color: var(--t3);
  font-size: 13px;
  line-height: 1.65;
}
.workspace-option-control {
  width: 120px;
  min-width: 0;
}
.workspace-option-control :deep(.el-select),
.workspace-inline-select :deep(.el-select),
.workspace-number-control :deep(.el-input-number) {
  width: 100%;
}
.workspace-inline-select,
.workspace-number-control {
  width: min(100%, 180px);
}
.workspace-extra-field {
  padding-top: var(--s5);
  margin-top: var(--s5);
  border-top: 1px dashed var(--bd);
}
.workspace-extra-field :deep(.el-form-item) {
  margin-bottom: 0;
}
.harness-policy-summary {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s2) var(--s4);
  padding: var(--s3) var(--s4);
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-md);
  background: var(--panel-soft);
  color: var(--t2);
  font-size: 13px;
}
.toggles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: var(--s2) var(--s4);
}
.toggles__row {
  display: flex;
  align-items: center;
  gap: var(--s3);
  min-height: 34px;
}
.toggles__lb {
  display: flex;
  flex-direction: column;
  min-width: 0;
  margin-right: auto;
}
.toggles__label {
  display: inline-flex;
  align-items: center;
}
@media (max-width: 640px) {
  .workspace-option-row {
    grid-template-columns: minmax(0, 1fr);
    align-items: stretch;
    gap: var(--s3);
  }
  .workspace-option-control,
  .workspace-inline-select,
  .workspace-number-control {
    width: 100%;
  }
}
.subagent-toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: var(--s4);
}
.subagent-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s4);
  width: 100%;
}
.subagent-option__type {
  flex: 0 0 auto;
  color: var(--t3);
  font-size: 12.5px;
}
.subagent-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr));
  gap: var(--s4);
}
.subagent-card {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel);
  box-shadow: var(--sh-card);
}
.subagent-card__main {
  display: flex;
  align-items: flex-start;
  gap: var(--s3);
  width: 100%;
  padding: var(--s4);
  color: inherit;
  font: inherit;
  text-align: left;
  background: transparent;
  border: 0;
  cursor: pointer;
  transition: background-color var(--dur) var(--ease);
}
.subagent-card__main:hover {
  background: var(--panel-soft);
}
.subagent-card__main:focus-visible {
  outline-offset: -2px;
}
.subagent-card__copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.subagent-card__copy strong {
  overflow: hidden;
  color: var(--t1);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.subagent-card__copy > span {
  display: -webkit-box;
  overflow: hidden;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.6;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.subagent-card__ft {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--s2);
  padding: 10px var(--s4);
  background: var(--panel-soft);
  border-top: 1px solid var(--bd-soft);
}
.subagent-card__meta {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  gap: var(--s1);
  min-width: 0;
}
.subagent-card__actions {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-left: auto;
}
.subagent-card__actions :deep(.el-button) {
  margin-left: 0;
}
.subagent-dialog__body {
  max-height: min(68vh, 700px);
  padding-right: var(--s2);
  overflow-y: auto;
  scrollbar-gutter: stable;
}
.rules-link {
  color: var(--pri-ink);
  font-size: 12.5px;
}
.rules-link:focus-visible {
  outline: 2px solid var(--pri-line);
  outline-offset: 2px;
}
.permission-tools {
  display: flex;
  flex-direction: column;
  gap: var(--s3);
}
.permission-tool {
  padding: 12px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.permission-tool__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
  min-width: 0;
}
.permission-tool__groups {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s2);
  margin-top: var(--s2);
}
.permission-rules {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
  margin-top: var(--s3);
}
.permission-rule {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: var(--s3);
  padding-top: var(--s2);
  border-top: 1px solid var(--bd-soft);
}
.permission-rule__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.permission-rule__main b {
  color: var(--t1);
  font-size: 13.5px;
}
.tabs :deep(.el-tabs__content) {
  overflow: visible;
}
@media (max-width: 1100px) {
  .f2,
  .f3 {
    grid-template-columns: 1fr;
  }
}
</style>
