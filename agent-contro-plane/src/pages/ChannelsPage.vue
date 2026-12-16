<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ArrowDown } from '@element-plus/icons-vue';
import {
  channelVersions,
  createChannel,
  deleteChannel,
  getChannel,
  listAgents,
  listChannelsPage,
  listChannelTypes,
  publishChannel,
  reloadAllChannels,
  reloadChannel,
  rollbackChannel,
  saveChannel,
} from '@/api/controlplane';
import type {
  ChannelBindingEntity,
  ChannelCapability,
  ChannelEntity,
  ChannelUpsert,
  ChannelView,
  DmScope,
  ReplyStyleName,
} from '@/api/controlplane/types';
import { confirmDeleteAction, notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import { queryKeys } from '@/lib/queryKeys';
import { agentDetailLink } from '@/lib/links';
import { agentDisplayName } from '@/lib/agentDisplay';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import AppNote from '@/components/ui/AppNote.vue';
import VersionsPanel from '@/components/controlplane/VersionsPanel.vue';
import DataPager from '@/components/ui/DataPager.vue';
import FieldLabel from '@/components/ui/FieldLabel.vue';
import { useDebounce } from '@/lib/useDebounce';
import { formatDateTime, formatRelative } from '@/lib/format';

const queryClient = useQueryClient();

const page = ref(1);
const pageSize = ref(10);
const keywordInput = ref('');
const keyword = useDebounce(keywordInput, 250);
const kindFilter = ref('');
const typeFilter = ref('');
const runFilter = ref('');
const pageQuery = computed(() => ({
  keyword: keyword.value ?? '',
  channelType: typeFilter.value,
  kind: kindFilter.value,
  runState: runFilter.value,
  page: page.value,
  size: pageSize.value,
}));
const { data: channelPage, isLoading, error, refetch } = useQuery({
  queryKey: ['channels', 'page', pageQuery],
  queryFn: () => listChannelsPage(pageQuery.value),
  placeholderData: (previous) => previous,
});

/* 类型清单是凭据表单的数据源；它只随后端代码变，所以缓存久一点没关系。 */
const { data: types } = useQuery({
  queryKey: queryKeys.channelTypes,
  queryFn: listChannelTypes,
  staleTime: 5 * 60 * 1000,
});

/* agent 下拉（绑定目标 + 渠道兜底）。 */
const { data: agents } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });

const list = computed(() => channelPage.value?.items ?? []);
const total = computed(() => channelPage.value?.total ?? 0);
watch([keyword, kindFilter, typeFilter, runFilter], () => {
  page.value = 1;
});
const agentNames = computed(() => (agents.value ?? []).map((row) => row.agentName).sort());

/**
 * agentNames 的 { name, displayName } 视图，只给下拉用。
 *
 * <p>为什么不把 agentNames 本身改成对象数组：它在 JS 里被当成纯粹的"标识列表"用
 * （新建规则时取第一个、校验引用是否存在），而下拉要的是"给人看的名字"。
 * 两者合成一个结构，会让读代码的人分不清某个位置拿到的到底是键还是名字。
 */
const agentOptions = computed(() =>
  (agents.value ?? [])
    .map((row) => ({ name: row.agentName, displayName: row.displayName || row.agentName }))
    .sort((a, b) => a.name.localeCompare(b.name)),
);

/** agent 标识 → 展示名（回落规则见 lib/agentDisplay.ts）。 */
const displayNameOf = computed(() => agentDisplayName(agents.value));

/**
 * agent 标识 → 详情地址（按类型选能力域 / 编排域，见 links.ts 的 agentDetailLink）。
 *
 * <p>渠道能绑定的 agent 两种类型都有（兜底 agent 可以是一个 REACT，绑定规则也可以是），
 * 所以不能像工作区页那样写死 /harness。
 */
function agentLinkOf(name: string): string {
  const type = (agents.value ?? []).find((row) => row.agentName === name)?.agentType ?? null;
  return agentDetailLink(name, type);
}

/*
 * 这里刻意**不**做「渠道 → 会话记录」的直达链接。
 *
 * 唯一能对上的是 run 表的 source（console / wecom / feishu / schedule），
 * 而 channelType 是 wecom-bot / wecom / feishu-bot 这一族取值 —— 两者要靠前缀猜。
 * 猜错的表现不是报错，而是"筛出来的会话跟这个渠道没关系"，比没有入口更难发现。
 * 想看这个渠道的消息去了哪，走上面的「兜底 Agent」→ 那个 agent 的会话记录，
 * 那条路径每一步都有库里的事实支撑。
 */

// ==================== 筛选 ====================

const typeOptions = computed(() => {
  const seen = new Set<string>();
  return (types.value ?? [])
    .filter((row) => {
      if (seen.has(row.typeId)) return false;
      seen.add(row.typeId);
      return true;
    })
    .map((row) => ({ label: row.label, value: row.typeId }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
});

const visible = list;

const isFiltered = computed(
  () =>
    Boolean(keywordInput.value || typeFilter.value || runFilter.value || kindFilter.value),
);

function reset() {
  kindFilter.value = '';
  typeFilter.value = '';
  runFilter.value = '';
  keywordInput.value = '';
}

// ==================== 展示口径（页面用的三处判断，写在这里避免模板里堆三元） ====================

/** 运行态：停用 / 装配失败 / 运行中 / 连接中 / 未运行 —— 五种，别压成两种。 */
function runText(row: ChannelView): string {
  if (!row.enabled) return '已停用';
  if (row.runtime.error) return '装配失败';
  if (row.runtime.started && row.runtime.alive) return '运行中';
  if (row.runtime.started) return '连接中';
  return '未运行';
}

function runTone(row: ChannelView): 'ok' | 'err' | 'wait' | 'off' {
  if (!row.enabled) return 'off';
  if (row.runtime.error) return 'err';
  if (row.runtime.started && row.runtime.alive) return 'ok';
  if (row.runtime.started) return 'wait';
  return 'off';
}

/** 发布态口语化：publishedVersion 为 null（从未发布）与"改过还没发"是两件事。 */
function publishText(row: ChannelView | null | undefined): string {
  if (!row) return '未发布';
  if (row.status === 'PUBLISHED') return `已发布 v${row.publishedVersion ?? row.version ?? 1}`;
  return row.publishedVersion === null ? '未发布' : '有改动待发布';
}

function publishTone(row: ChannelView | null | undefined): 'ok' | 'rw' | 'off' {
  if (!row) return 'off';
  if (row.status === 'PUBLISHED') return 'ok';
  return row.publishedVersion === null ? 'off' : 'rw';
}

function updateText(row: ChannelView): string {
  return row.updatedAtMs ? formatRelative(row.updatedAtMs) : '—';
}

function updateTitle(row: ChannelView): string {
  return row.updatedAtMs ? formatDateTime(row.updatedAtMs) : '';
}

function tierLabel(tier: string): string {
  return TIERS.find((item) => item.key === tier)?.label ?? '路由规则';
}

// ==================== 编辑抽屉 ====================

/** 绑定规则的可编辑行：把"七个字段"折成"条件类型 + 值"。 */
interface RuleRow {
  tier: string;
  value: string;
  /** 仅 guild+roles 用：逗号分隔。 */
  roles: string;
  agentId: string;
  sessionScope: DmScope | '';
}

/**
 * 编辑草稿。
 *
 * 字段与 ChannelEntity 对齐（而不是复用一个 ChannelView），因为这里是"可编辑的形状"：
 * dmScope / replyStyle / 条件值都允许是空串，提交前再归一成 null。
 */
interface ChannelDraft {
  channelId: string;
  channelType: string;
  displayName: string;
  description: string;
  ownerId: string;
  defaultAgentId: string;
  dmScope: DmScope | '';
  replyStyle: ReplyStyleName | '';
  enabled: boolean;
  /** 凭据：key → 用户输入（值统一按字符串编辑；agentId 这类数字由后端自己解析）。 */
  properties: Record<string, string>;
  rules: RuleRow[];
}

const TIERS = [
  { key: 'peer', label: '精确对话对象（单聊用户 / 群）' },
  { key: 'parentPeer', label: '父级对话对象（线程继承）' },
  { key: 'guildRoles', label: '服务器 + 角色' },
  { key: 'guild', label: '服务器 / 工作区' },
  { key: 'team', label: '团队' },
  { key: 'account', label: '账号（多机器人区分）' },
  { key: 'channel', label: '渠道标识' },
];

const DM_SCOPE_LABELS: Record<DmScope, string> = {
  MAIN: '统一会话',
  PER_PEER: '按对话对象隔离',
  PER_CHANNEL_PEER: '按渠道和对话对象隔离',
  PER_ACCOUNT_CHANNEL_PEER: '按账号、渠道和对话对象隔离',
};

const REPLY_STYLE_LABELS: Record<ReplyStyleName, string> = {
  WECOM_THINK: '企微思考消息',
  FEISHU_CARD: '飞书卡片消息',
};

function dmScopeLabel(value: string): string {
  return DM_SCOPE_LABELS[value as DmScope] ?? value;
}

function replyStyleLabel(value: string): string {
  return REPLY_STYLE_LABELS[value as ReplyStyleName] ?? value;
}

/*
 * 单聊会话范围与回复风格的可选值<b>不再写在这里</b>：它们随类型而变
 * （回调式没有回复风格、长连接机器人没有 dmScope），由 /api/channels/types 的 capabilities 给出。
 * 写死在页面上意味着"后端多支持了一种取值"会被这一行静默吃掉。
 */

const drawerOpen = ref(false);
const creating = ref(false);
const draft = ref<ChannelDraft | null>(null);
const changeNote = ref('');

/** 当前草稿类型的描述（凭据表单按它渲染）。 */
const draftDescriptor = computed(() => {
  const typeId = draft.value?.channelType;
  return (types.value ?? []).find((item) => item.typeId === typeId) ?? null;
});

/**
 * 草稿里能给出结论的必填项。
 *
 * <p>本页原先<b>一条前端校验都没有</b>：保存按钮永远可点，缺什么只能靠后端 400 告诉你。
 * 这里把三类必填补齐：
 * <ol>
 *   <li>channelId / 类型 —— 运行时的注册键与适配器选择，缺了连渠道都建不出来；</li>
 *   <li>展示名 —— 列表首列取它，留空整列会空掉（后端 validateChannel 也拦）；</li>
 *   <li>类型的必填凭据 —— {@code ChannelPropertySpec.required} 这个标志从建表起就存在，
 *       但<b>从来没有被读过</b>。不读它的后果不只是"晚一点报错"：collectProperties 会把
 *       空的凭据整个略过，于是保存等于把已有凭据清成 null，而页面上看不出发生了什么。</li>
 * </ol>
 */
const draftProblems = computed(() => {
  const problems: string[] = [];
  const current = draft.value;
  if (!current) return problems;
  if (!current.channelId.trim()) problems.push('渠道标识不能为空');
  if (!current.channelType.trim()) problems.push('接入类型不能为空');
  if (!current.displayName.trim()) problems.push('展示名不能为空');
  for (const spec of draftDescriptor.value?.properties ?? []) {
    if (spec.required && !(current.properties[spec.key] ?? '').trim()) {
      problems.push(`${spec.label} 不能为空`);
    }
  }
  return problems;
});
const canSave = computed(() => draftProblems.value.length === 0);

/** 校验失败时直接标红对应输入框 / 下拉框；底部不再展示缺失项清单。 */
const invalidChannelFields = computed(() => {
  const current = draft.value;
  const propertyKeys = new Set<string>();
  if (current) {
    for (const spec of draftDescriptor.value?.properties ?? []) {
      if (spec.required && !(current.properties[spec.key] ?? '').trim()) {
        propertyKeys.add(spec.key);
      }
    }
  }
  return {
    channelId: Boolean(current && !current.channelId.trim()),
    channelType: Boolean(current && !current.channelType.trim()),
    displayName: Boolean(current && !current.displayName.trim()),
    propertyKeys,
  };
});
/**
 * 「不适用」占位 —— 类型清单还没加载回来时按它算。
 * 宁可少显示一个控件，也不要显示一个填了不生效的控件：后者用户没法自查。
 */
const NOT_APPLICABLE: ChannelCapability = { options: [], note: null };

/**
 * 某个类型对两个行为参数的支持情况。
 *
 * <p>模板与提交走同一个函数，是为了避免"页面按 A 判断、提交按 B 判断"——
 * 那会造出"控件看得见、值却被丢掉"这种两边都不报错的错位。
 */
function capabilitiesOf(typeId: string) {
  const descriptor = (types.value ?? []).find((item) => item.typeId === typeId) ?? null;
  return {
    dmScope: descriptor?.dmScope ?? NOT_APPLICABLE,
    replyStyle: descriptor?.replyStyle ?? NOT_APPLICABLE,
  };
}

const draftCaps = computed(() => capabilitiesOf(draft.value?.channelType ?? ''));

const propertyCount = computed(() => draftDescriptor.value?.properties.length ?? 0);

function isWideProperty(index: number): boolean {
  return propertyCount.value % 2 === 1 && index === propertyCount.value - 1;
}

/**
 * 只有一个可选值的行为参数直接填上。
 *
 * <p>目前只有长连接机器人的回复风格属于这种（该平台只有一种渲染器）。
 * 留空会逼用户点开下拉、再从唯一一项里选一次 —— 那一步不产生任何信息。
 */
function applyCapabilityDefaults(target: ChannelDraft) {
  const caps = capabilitiesOf(target.channelType);
  if (caps.dmScope.options.length === 1 && target.dmScope === '') {
    target.dmScope = caps.dmScope.options[0] as DmScope;
  }
  if (caps.replyStyle.options.length === 1 && target.replyStyle === '') {
    target.replyStyle = caps.replyStyle.options[0] as ReplyStyleName;
  }
}

/** 正在编辑的渠道名；空串 = 新建（此时不发详情请求）。 */
const editingId = ref('');

/*
 * 详情查询（含明文凭据）。
 *
 * 它只在"要编辑某个已存在的渠道"时有意义，所以用 editingId 是否为空来开关 ——
 * 而不是用抽屉开合：新建时抽屉开着但没有 id 可查，查了也是 404。
 *
 * 注意这里不靠 watch(data) 去填草稿：详情可能早已在缓存里（第二次打开同一个渠道），
 * 那时 data 不会变化，watch 永远不触发，抽屉就空着。所以由 openEdit 主动 await refetch 后填。
 */
const detailQuery = useQuery({
  queryKey: computed(() => queryKeys.channelDetail(editingId.value)),
  queryFn: () => getChannel(editingId.value),
  enabled: computed(() => editingId.value !== ''),
});

const versionsQuery = useQuery({
  queryKey: computed(() => queryKeys.resourceVersions('channel', editingId.value)),
  queryFn: () => channelVersions(editingId.value),
  enabled: computed(() => editingId.value !== ''),
});

const selectedView = computed<ChannelView | null>(() => {
  const detailed = detailQuery.data.value;
  if (detailed && detailed.channelId === editingId.value) return detailed;
  return list.value.find((row) => row.channelId === editingId.value) ?? null;
});

function emptyDraft(): ChannelDraft {
  const seed: ChannelDraft = {
    channelId: '',
    // 默认取第一个可用类型：让"新建"点开后表单就有内容，而不是一片空白等着报错
    channelType: types.value?.[0]?.typeId ?? '',
    displayName: '',
    description: '',
    ownerId: '',
    defaultAgentId: '',
    dmScope: '',
    replyStyle: '',
    enabled: true,
    properties: {},
    rules: [],
  };
  // 新建也要走一次默认值填充：否则用户必须手动选那个唯一可选的回复风格，
  // 而漏选的表现是保存后回复风格为空（后端会按平台推断，但页面上看不出这一点）。
  applyCapabilityDefaults(seed);
  return seed;
}

/**
 * 用户手动切换类型时的收尾：清掉上一个类型的凭据，再补上新类型的单选项默认值。
 *
 * <p>为什么绑在 select 的 change 上而不是 watch 字段：watch 会在"程序填入草稿"时也触发
 * （编辑已有渠道 → 填入 channelType → watch 立刻把刚填好的凭据清空）。
 * 那是很难自查的一类 bug：页面看起来正常，只是凭据永远是空的。
 */
function onTypeChange() {
  if (!draft.value) return;
  draft.value.properties = {};
  applyCapabilityDefaults(draft.value);
}

function openCreate() {
  creating.value = true;
  editingId.value = '';
  changeNote.value = '';
  draft.value = emptyDraft();
  drawerOpen.value = true;
}

function openEdit(row: ChannelView) {
  creating.value = false;
  editingId.value = row.channelId;
  changeNote.value = '';
  // 先用列表里那份顶上，抽屉立刻有内容；它是打码的，所以只作占位（见 toDraft 的 masked 分支）
  draft.value = toDraft(row, true);
  drawerOpen.value = true;
  void fillFromDetail();
}

/**
 * 取详情（明文凭据）并覆盖草稿。
 *
 * <p>显式 refetch 而不是等 watch：详情可能已在缓存里，那时 data 不会变化。
 * 取回前先记住 id，取回后比对一次 —— 用户可能在请求飞行期间就切到了另一个渠道，
 * 那时把旧响应写进草稿会让"编辑 A 却看到 B 的凭据"。
 */
async function fillFromDetail() {
  const id = editingId.value;
  const result = await detailQuery.refetch();
  if (creating.value || editingId.value !== id || !result.data) return;
  draft.value = toDraft(result.data);
}

function toDraft(view: ChannelView, masked = false): ChannelDraft {
  const properties: Record<string, string> = {};
  for (const [key, value] of Object.entries(view.properties ?? {})) {
    // 列表接口里敏感字段是 ******；先不填，等详情接口把明文带回来后整体覆盖，
    // 免得用户在等待的瞬间看到一串星号并把它当成真值提交。
    if (masked && value === '******') continue;
    properties[key] = value === null || value === undefined ? '' : String(value);
  }
  return {
    channelId: view.channelId,
    channelType: view.channelType,
    displayName: view.displayName ?? '',
    description: view.description ?? '',
    ownerId: view.ownerId ?? '',
    defaultAgentId: view.defaultAgentId ?? '',
    dmScope: view.dmScope ?? '',
    replyStyle: view.replyStyle ?? '',
    enabled: view.enabled,
    properties,
    rules: (view.bindings ?? []).map(toRule),
  };
}

function toRule(binding: ChannelBindingEntity): RuleRow {
  let tier = 'peer';
  let value = binding.peer ?? '';
  if (binding.parentPeer) {
    tier = 'parentPeer';
    value = binding.parentPeer;
  } else if (binding.guild) {
    // roles 非空 = guild+roles 层；空 = guild 层。两者是官方里不同的层，不能合并。
    tier = binding.roles && binding.roles.length > 0 ? 'guildRoles' : 'guild';
    value = binding.guild;
  } else if (binding.team) {
    tier = 'team';
    value = binding.team;
  } else if (binding.account) {
    tier = 'account';
    value = binding.account;
  } else if (binding.channel) {
    tier = 'channel';
    value = binding.channel;
  }
  return {
    tier,
    value,
    roles: (binding.roles ?? []).join(', '),
    agentId: binding.agentId,
    sessionScope: binding.sessionScope ?? '',
  };
}

function addRule() {
  draft.value?.rules.push({
    tier: 'peer',
    value: '',
    roles: '',
    agentId: agentNames.value[0] ?? '',
    sessionScope: '',
  });
}

function removeRule(index: number) {
  draft.value?.rules.splice(index, 1);
}

/** 草稿 → 提交载荷：空串归一成 null，绑定按行序写 sortOrder。 */
function toPayload(current: ChannelDraft): ChannelUpsert {
  // 行为参数按"当前类型支不支持"决定写不写：不支持就写 null，而不是把库里的历史值原样带回去 ——
  // 留着它 = 页面上看不见、库里却躺着一个配了不生效的值（长连接机器人与 GitLab 都是这类）。
  const caps = capabilitiesOf(current.channelType);
  const entity: ChannelEntity = {
    channelId: current.channelId.trim(),
    channelType: current.channelType,
    // 展示名不走 blank()：它是必填且类型就是 string，归一成 null 既过不了类型检查、
    // 也会在后端 NOT NULL 列上撞出一个英文 SQL 报错（页面已经拦过空值，这里只做 trim）。
    displayName: current.displayName.trim(),
    description: blank(current.description),
    ownerId: blank(current.ownerId),
    defaultAgentId: blank(current.defaultAgentId),
    dmScope: caps.dmScope.options.length > 0 && current.dmScope !== '' ? current.dmScope : null,
    replyStyle:
      caps.replyStyle.options.length > 0 && current.replyStyle !== '' ? current.replyStyle : null,
    properties: collectProperties(current),
    enabled: current.enabled,
    // 治理列由后端维护（新建置 v1 / DRAFT，保存时推进草稿版本），这里给 null 占位
    status: 'DRAFT',
    version: null,
    publishedVersion: null,
    publishedAtMs: null,
    createdAtMs: null,
    updatedAtMs: null,
    createdBy: null,
    updatedBy: null,
  };
  return {
    channel: entity,
    bindings: current.rules
      .filter((rule) => rule.agentId.trim() !== '')
      .map((rule, index) =>
        toBinding(current.channelId.trim(), rule, index, caps.dmScope.options.length > 0),
      ),
  };
}

/** 凭据只提交"这个类型认识且用户真的填了"的键 —— 空值不写，免得保存出一个空凭据。 */
function collectProperties(current: ChannelDraft): Record<string, unknown> | null {
  const descriptor = (types.value ?? []).find((item) => item.typeId === current.channelType);
  if (!descriptor) return null;
  const result: Record<string, unknown> = {};
  for (const spec of descriptor.properties) {
    const value = (current.properties[spec.key] ?? '').trim();
    if (value !== '') result[spec.key] = value;
  }
  return Object.keys(result).length === 0 ? null : result;
}

function toBinding(
  channelId: string,
  rule: RuleRow,
  index: number,
  dmScopeAllowed: boolean,
): ChannelBindingEntity {
  const value = rule.value.trim();
  const roles =
    rule.tier === 'guildRoles'
      ? rule.roles
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item !== '')
      : [];
  return {
    id: null,
    channelId,
    agentId: rule.agentId.trim(),
    peer: rule.tier === 'peer' ? value : null,
    parentPeer: rule.tier === 'parentPeer' ? value : null,
    guild: rule.tier === 'guild' || rule.tier === 'guildRoles' ? value : null,
    roles: roles.length > 0 ? roles : null,
    team: rule.tier === 'team' ? value : null,
    account: rule.tier === 'account' ? value : null,
    channel: rule.tier === 'channel' ? value : null,
    // 绑定级的会话范围覆盖，优先级高于渠道级 dmScope —— 类型不支持时同样要写 null，
    // 否则会从库里捞出一个页面上已经不显示、却仍在参与求值的值。
    sessionScope: dmScopeAllowed && rule.sessionScope !== '' ? rule.sessionScope : null,
    sortOrder: index,
  };
}

const blank = (value: string) => (value.trim() === '' ? null : value.trim());

// ==================== 写操作 ====================

const busy = computed(
  () =>
    saveMutation.isPending.value ||
    publishMutation.isPending.value ||
    deleteMutation.isPending.value ||
    reloadMutation.isPending.value,
);

function invalidateAll(channelId?: string) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.channels });
  if (channelId) {
    void queryClient.invalidateQueries({ queryKey: ['versions', 'channel', channelId] });
  }
}

const saveMutation = useMutation({
  mutationFn: async () => {
    const current = draft.value;
    if (!current) throw new Error('没有正在编辑的渠道');
    const payload = toPayload(current);
    return creating.value
      ? createChannel(payload)
      : saveChannel(editingId.value, payload);
  },
  onSuccess: (view) => {
    notifySuccess(creating.value ? '已新建草稿' : '已保存草稿');
    creating.value = false;
    editingId.value = view.channelId;
    draft.value = toDraft(view);
    invalidateAll(view.channelId);
  },
  onError: (err) => notifyFailure(err, '保存失败'),
});

const publishMutation = useMutation({
  mutationFn: async () => {
    // 先保存再发布：这样"点发布"永远发布的是屏幕上看到的内容，
    // 而不是"上次保存的内容 + 这次没保存的改动"（后者是最让人困惑的一类行为）。
    const current = draft.value;
    if (!current) throw new Error('没有正在编辑的渠道');
    const saved = creating.value
      ? await createChannel(toPayload(current))
      : await saveChannel(editingId.value, toPayload(current));
    creating.value = false;
    editingId.value = saved.channelId;
    return publishChannel(saved.channelId, changeNote.value || undefined);
  },
  onSuccess: (view) => {
    if (view.runtime.error) {
      // 发布成功（库里已是新版）但装配失败：必须显式告警，否则会出现
      // "页面上显示已发布、线上却还是旧实例"的哑谜。
      notifyFailure(new Error(view.runtime.error), '已发布，但装配失败');
    } else {
      notifySuccess('已发布并生效', runText(view));
    }
    draft.value = toDraft(view);
    invalidateAll(view.channelId);
  },
  onError: (err) => notifyFailure(err, '发布失败'),
});

const deleteMutation = useMutation({
  mutationFn: (channelId: string) => deleteChannel(channelId),
  onSuccess: (_result, channelId) => {
    notifySuccess('已删除');
    drawerOpen.value = false;
    draft.value = null;
    invalidateAll(channelId);
  },
  onError: (err) => notifyFailure(err, '删除失败'),
});

const reloadMutation = useMutation({
  mutationFn: (channelId: string) => reloadChannel(channelId),
  onSuccess: (view) => {
    if (view.runtime.error) notifyFailure(new Error(view.runtime.error), '重载未成功');
    else notifySuccess('已重新装配', `${view.displayName || '渠道'}：${runText(view)}`);
    if (draft.value && draft.value.channelId === view.channelId) draft.value = toDraft(view);
    invalidateAll(view.channelId);
  },
  onError: (err) => notifyFailure(err, '重载失败'),
});

const reloadAllMutation = useMutation({
  mutationFn: reloadAllChannels,
  onSuccess: (result) => {
    notifySuccess(
      '全量重载完成',
      `纳管 agent ${result.gateway.agentIds.length} 个，运行中渠道 ${result.channels.filter((row) => row.runtime.alive).length} 个。`,
    );
    invalidateAll();
  },
  onError: (err) => notifyFailure(err, '全量重载失败'),
});

const rollbackMutation = useMutation({
  mutationFn: (version: number) => rollbackChannel(editingId.value, version),
  onSuccess: (result) => {
    notifySuccess('已回滚到草稿');
    draft.value = toDraft(result.channel);
    void versionsQuery.refetch();
    invalidateAll(editingId.value);
  },
  onError: (err) => notifyFailure(err, '回滚失败'),
});

async function confirmDelete(row: ChannelView) {
  const ok = await confirmDeleteAction({
    entity: '渠道',
    name: row.displayName || '未命名渠道',
    detail: '绑定规则与全部版本快照会一并移除，运行实例也会停止。',
  });
  if (!ok) return;
  deleteMutation.mutate(row.channelId);
}

type ChannelRowCommand = {
  action: 'reload' | 'delete';
  row: ChannelView;
};

function handleRowCommand(command: ChannelRowCommand) {
  if (command.action === 'reload') {
    reloadMutation.mutate(command.row.channelId);
    return;
  }
  void confirmDelete(command.row);
}

function deleteCurrentChannel() {
  const row = selectedView.value;
  if (row) void confirmDelete(row);
}

function confirmRollback(version: number) {
  rollbackMutation.mutate(version);
}
</script>

<template>
  <PageHeader title="渠道接入" subtitle="管理消息渠道、消息路由与发布状态。">
    <template #actions>
      <el-button :loading="reloadAllMutation.isPending.value" @click="reloadAllMutation.mutate()">
        重载全部渠道
      </el-button>
      <el-button type="primary" @click="openCreate">+ 接入渠道</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: total, noun: '个渠道' }">
    <FilterField label="关键字" width="260px">
      <el-input v-model="keywordInput" placeholder="渠道名称 / 用途说明 / 兜底智能体" clearable />
    </FilterField>
    <FilterField label="渠道形态" width="180px">
      <el-select v-model="kindFilter" placeholder="全部形态" clearable>
        <el-option label="长连接机器人" value="BOT" />
        <el-option label="回调式接入" value="OFFICIAL" />
      </el-select>
    </FilterField>
    <FilterField label="接入类型" width="200px">
      <el-select v-model="typeFilter" placeholder="全部类型" clearable>
        <el-option
          v-for="item in typeOptions"
          :key="item.value"
          :label="item.label"
          :value="item.value"
        />
      </el-select>
    </FilterField>
    <FilterField label="运行状态" width="160px">
      <el-select v-model="runFilter" placeholder="全部状态" clearable>
        <el-option label="运行中" value="up" />
        <el-option label="未运行" value="down" />
        <el-option label="装配失败" value="trouble" />
      </el-select>
    </FilterField>
    <template #actions>
      <el-button :disabled="!isFiltered" @click="reset">重置</el-button>
    </template>
  </FilterBar>

  <TableCard :loading="isLoading">
    <EmptyState
      v-if="error"
      title="渠道列表暂时无法加载"
      hint="请稍后重试；问题持续时可联系管理员。"
    >
      <template #action>
        <el-button @click="refetch()">重新加载</el-button>
      </template>
    </EmptyState>
    <EmptyState
      v-else-if="visible.length === 0"
      :title="total === 0 && !isFiltered ? '还没有接入渠道' : '没有符合条件的渠道'"
      :hint="
        total === 0 && !isFiltered
          ? '接入企业微信、飞书等消息平台后，可在这里统一管理路由与发布状态。'
          : '调整筛选条件后重试。'
      "
    >
      <template #action>
        <el-button
          v-if="total === 0 && !isFiltered"
          type="primary"
          @click="openCreate"
        >
          + 接入渠道
        </el-button>
        <el-button v-else @click="reset">重置筛选</el-button>
      </template>
    </EmptyState>
    <el-table v-else :data="visible" row-key="channelId">
      <el-table-column label="渠道" min-width="190">
        <template #default="{ row }">
          <div class="cell">
            <span class="strong channel-name" :title="row.displayName || '未命名渠道'">
              {{ row.displayName || '未命名渠道' }}
            </span>
            <span v-if="row.description" class="cell-sub" :title="row.description">
              {{ row.description }}
            </span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="接入方式" min-width="150">
        <template #default="{ row }">
          <span>{{ row.typeLabel ?? '未知类型' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="消息路由" min-width="190">
        <template #default="{ row }">
          <span v-if="!row.defaultAgentId" class="muted">网关主智能体</span>
          <router-link v-else class="lk route-agent" :to="agentLinkOf(row.defaultAgentId)">
            {{ displayNameOf(row.defaultAgentId) }}
          </router-link>
        </template>
      </el-table-column>
      <el-table-column label="发布状态" min-width="145">
        <template #default="{ row }">
          <div class="cell">
            <div>
              <AppBadge :variant="publishTone(row)">{{ publishText(row) }}</AppBadge>
            </div>
            <span
              v-if="row.status === 'DRAFT' && row.publishedVersion !== null"
              class="cell-sub"
            >
              线上 v{{ row.publishedVersion }}
            </span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="运行状态" width="112">
        <template #default="{ row }">
          <AppBadge :variant="runTone(row)">{{ runText(row) }}</AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="更新时间" width="128">
        <template #default="{ row }">
          <span class="updated-at" :title="updateTitle(row)">{{ updateText(row) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="152" fixed="right" align="right">
        <template #default="{ row }">
          <div class="table-actions">
            <el-button link type="primary" @click="openEdit(row)">查看 / 编辑</el-button>
            <el-dropdown
              trigger="click"
              popper-class="agent-more-menu"
              @command="handleRowCommand"
            >
              <el-button link>
                更多
                <el-icon class="el-icon--right"><ArrowDown /></el-icon>
              </el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item :command="{ action: 'reload', row }">重载</el-dropdown-item>
                  <el-dropdown-item
                    divided
                    class="is-danger"
                    :command="{ action: 'delete', row }"
                  >
                    删除
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>

  <DataPager
    v-if="!isLoading && !error && total > 0"
    v-model:page="page"
    v-model:page-size="pageSize"
    :total="total"
  />

  <el-drawer v-model="drawerOpen" size="880px" :with-header="false" destroy-on-close>
    <div v-if="draft" class="dw">
      <header class="dw__hd">
        <div class="dw__ttl">
          <span class="strong dw__name" :title="creating ? '接入新渠道' : draft.displayName">
            {{ creating ? '接入新渠道' : draft.displayName || '未命名渠道' }}
          </span>
          <AppBadge
            v-if="!creating && selectedView"
            :variant="publishTone(selectedView)"
          >
            {{ publishText(selectedView) }}
          </AppBadge>
          <AppBadge v-if="!creating && selectedView" :variant="runTone(selectedView)">
            {{ runText(selectedView) }}
          </AppBadge>
          <span v-if="detailQuery.isLoading.value" class="hint">加载详情…</span>
        </div>
        <div class="row dw__actions">
          <el-button
            :loading="saveMutation.isPending.value"
            :disabled="!canSave || (busy && !saveMutation.isPending.value)"
            @click="saveMutation.mutate()"
          >
            保存草稿
          </el-button>
          <el-button
            type="primary"
            :loading="publishMutation.isPending.value"
            :disabled="!canSave || (busy && !publishMutation.isPending.value)"
            @click="publishMutation.mutate()"
          >
            发布并生效
          </el-button>
          <el-dropdown
            v-if="!creating"
            trigger="click"
            popper-class="agent-more-menu"
            @command="deleteCurrentChannel"
          >
            <el-button :disabled="busy">
              更多
              <el-icon class="el-icon--right"><ArrowDown /></el-icon>
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="delete" class="is-danger">删除</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>

      <div class="dw__bd">
        <AppNote v-if="!creating && selectedView?.runtime.error" tone="warn" class="diagnostic">
          <div class="diagnostic__hd">
            <strong>运行诊断</strong>
            <span>渠道当前未能正常运行，错误信息如下：</span>
          </div>
          <p class="diagnostic__msg">{{ selectedView.runtime.error }}</p>
        </AppNote>

        <section class="form-section form-section--first">
          <div class="form-section__hd"><h3>基础信息</h3></div>
          <el-form label-position="top">
            <div class="form-2col">
              <el-form-item v-if="creating" required :class="{ 'is-error': invalidChannelFields.channelId }">
                <template #label>
                  <FieldLabel
                    label="渠道标识"
                    help="渠道的稳定标识，创建后不可修改。"
                  />
                </template>
                <el-input
                  v-model="draft.channelId"
                  class="mono"
                  placeholder="例如 deployment_agent-bot"
                />
              </el-form-item>
              <el-form-item required :class="{ 'is-error': invalidChannelFields.channelType }">
                <template #label>
                  <FieldLabel
                    label="接入类型"
                    :help="draftDescriptor?.description ?? '选择消息平台和接入方式。'"
                  />
                </template>
                <el-select
                  v-model="draft.channelType"
                  :disabled="!creating"
                  @change="onTypeChange"
                  placeholder="选择接入方式"
                >
                  <el-option
                    v-for="item in types ?? []"
                    :key="item.typeId"
                    :label="item.label"
                    :value="item.typeId"
                  />
                </el-select>
              </el-form-item>
              <el-form-item required :class="{ 'is-error': invalidChannelFields.displayName }">
                <template #label>
                  <FieldLabel label="展示名" help="在渠道列表中展示的业务名称。" />
                </template>
                <el-input v-model="draft.displayName" placeholder="例如 企微主机器人" />
              </el-form-item>
              <el-form-item :class="{ 'form-grid__wide': !creating }">
                <template #label>
                  <span class="row">
                    <FieldLabel
                      label="兜底智能体"
                      help="未命中路由规则时使用的智能体；留空时使用网关主智能体。"
                    />
                    <router-link
                      v-if="draft.defaultAgentId"
                      class="hint lk"
                      :to="agentLinkOf(draft.defaultAgentId)"
                    >
                      去编排
                    </router-link>
                  </span>
                </template>
                <el-select
                  v-model="draft.defaultAgentId"
                  filterable
                  clearable
                  placeholder="不填时使用网关主智能体"
                >
                  <el-option
                    v-for="item in agentOptions"
                    :key="item.name"
                    :label="item.displayName"
                    :value="item.name"
                  />
                </el-select>
              </el-form-item>
            </div>

            <el-form-item>
              <template #label>
                <FieldLabel label="用途说明" help="说明渠道的业务场景、消息来源或负责人。" />
              </template>
              <el-input v-model="draft.description" placeholder="请输入说明" />
            </el-form-item>

            <div class="setting-grid">
              <el-form-item>
                <template #label>
                  <FieldLabel label="启用渠道" help="停用后不再接收或处理该渠道的新消息。" />
                </template>
                <el-switch v-model="draft.enabled" />
              </el-form-item>
              <el-form-item>
                <template #label>
                  <FieldLabel
                    label="单聊会话范围"
                    help="决定不同私聊消息是否共享上下文。"
                  />
                </template>
                <el-select
                  v-if="draftCaps.dmScope.options.length > 0"
                  v-model="draft.dmScope"
                  clearable
                  placeholder="使用平台默认"
                >
                  <el-option
                    v-for="item in draftCaps.dmScope.options"
                    :key="item"
                    :label="dmScopeLabel(item)"
                    :value="item"
                  />
                </el-select>
                <div v-else class="unavailable">该类型不适用</div>
              </el-form-item>
              <el-form-item>
                <template #label>
                  <FieldLabel label="回复风格" help="决定消息回复的呈现方式。" />
                </template>
                <el-select
                  v-if="draftCaps.replyStyle.options.length > 0"
                  v-model="draft.replyStyle"
                  clearable
                  placeholder="按平台默认"
                >
                  <el-option
                    v-for="item in draftCaps.replyStyle.options"
                    :key="item"
                    :label="replyStyleLabel(item)"
                    :value="item"
                  />
                </el-select>
                <div v-else class="unavailable">该类型不适用</div>
              </el-form-item>
            </div>
          </el-form>
        </section>

        <section class="form-section">
          <div class="form-section__hd">
            <h3>连接凭据</h3>
          </div>
          <el-form v-if="propertyCount > 0" label-position="top">
            <div class="form-2col">
              <el-form-item
                v-for="(spec, index) in draftDescriptor?.properties ?? []"
                :key="spec.key"
                :required="spec.required"
                :class="{ 'form-grid__wide': isWideProperty(index), 'is-error': invalidChannelFields.propertyKeys.has(spec.key) }"
              >
                <template #label>
                  <FieldLabel
                    :label="spec.label"
                    :help="
                      spec.hint ??
                      (spec.secret
                        ? '平台提供的接入密钥，请妥善保管。'
                        : '平台接入所需的连接参数。')
                    "
                  />
                </template>
                <el-input
                  v-model="draft.properties[spec.key]"
                  :type="spec.secret ? 'password' : 'text'"
                  :show-password="spec.secret"
                  :placeholder="spec.placeholder ?? ''"
                  class="mono"
                />
              </el-form-item>
            </div>
          </el-form>
          <p v-else class="hint">该接入类型无需连接凭据。</p>
        </section>

        <section class="form-section">
          <div class="form-section__hd">
            <h3>消息路由</h3>
          </div>
          <div v-if="draft.rules.length > 0" class="rule-list">
            <article
              v-for="(rule, index) in draft.rules"
              :key="index"
              class="rule-card"
            >
              <header class="rule-card__hd">
                <div class="rule-card__title">
                  <span class="ordnum">{{ index + 1 }}</span>
                  <div>
                    <strong>路由规则 {{ index + 1 }}</strong>
                    <span>{{ tierLabel(rule.tier) }}</span>
                  </div>
                </div>
                <el-button link type="danger" @click="removeRule(index)">移除</el-button>
              </header>

              <el-form label-position="top">
                <div class="form-2col">
                  <el-form-item>
                    <template #label>
                      <FieldLabel label="条件类型" help="根据消息来源选择匹配方式。" />
                    </template>
                    <el-select v-model="rule.tier">
                      <el-option
                        v-for="item in TIERS"
                        :key="item.key"
                        :label="item.label"
                        :value="item.key"
                      />
                    </el-select>
                  </el-form-item>
                  <el-form-item>
                    <template #label>
                      <FieldLabel
                        label="匹配值"
                        help="填写平台中的用户、群、服务器、团队或渠道标识。"
                      />
                    </template>
                    <el-input
                      v-model="rule.value"
                      class="mono"
                      placeholder="请输入对应标识"
                    />
                  </el-form-item>
                  <el-form-item v-if="rule.tier === 'guildRoles'">
                    <template #label>
                      <FieldLabel label="角色" help="多个角色用逗号分隔。" />
                    </template>
                    <el-input
                      v-model="rule.roles"
                      class="mono"
                      placeholder="例如 ops, reviewer"
                    />
                  </el-form-item>
                  <el-form-item
                    :class="{
                      'form-grid__wide':
                        rule.tier !== 'guildRoles' &&
                        draftCaps.dmScope.options.length === 0,
                    }"
                  >
                    <template #label>
                      <FieldLabel label="交给智能体" help="命中该条件后处理消息的智能体。" />
                    </template>
                    <el-select v-model="rule.agentId" filterable>
                      <el-option
                        v-for="item in agentOptions"
                        :key="item.name"
                        :label="item.displayName"
                        :value="item.name"
                      />
                    </el-select>
                  </el-form-item>
                  <el-form-item
                    v-if="draftCaps.dmScope.options.length > 0"
                    :class="{ 'form-grid__wide': rule.tier === 'guildRoles' }"
                  >
                    <template #label>
                      <FieldLabel label="会话范围" help="覆盖该条规则继承的渠道级设置。" />
                    </template>
                    <el-select
                      v-model="rule.sessionScope"
                      clearable
                      placeholder="继承渠道设置"
                    >
                      <el-option
                        v-for="item in draftCaps.dmScope.options"
                        :key="item"
                        :label="dmScopeLabel(item)"
                        :value="item"
                      />
                    </el-select>
                  </el-form-item>
                </div>
              </el-form>
            </article>
          </div>

          <div v-else class="rule-empty">
            <div>
              <strong>尚未设置路由规则</strong>
              <p class="hint">渠道消息将统一交给兜底智能体处理。</p>
            </div>
            <el-button @click="addRule">+ 添加规则</el-button>
          </div>

          <div v-if="draft.rules.length > 0" class="rule-list__actions">
            <el-button @click="addRule">+ 添加规则</el-button>
          </div>
        </section>

        <section v-if="!creating" class="form-section">
          <div class="form-section__hd"><h3>版本历史</h3></div>
          <el-form label-position="top" class="version-note">
            <el-form-item>
              <template #label>
                <FieldLabel label="发布说明" help="记录本次变更，便于后续追溯。" />
              </template>
              <el-input v-model="changeNote" placeholder="请输入本次发布的主要变更" />
            </el-form-item>
          </el-form>
          <VersionsPanel
            :versions="versionsQuery.data.value ?? []"
            :loading="versionsQuery.isLoading.value"
            :published-version="selectedView?.publishedVersion ?? null"
            @rollback="confirmRollback"
          />
        </section>
      </div>
    </div>
  </el-drawer>
</template>

<style scoped>
.cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.cell-sub {
  display: block;
  min-width: 0;
  overflow: hidden;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.channel-name,
.route-agent {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.route-agent {
  width: fit-content;
}
.updated-at {
  color: var(--t2);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.table-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--s2);
}
.table-actions :deep(.el-button),
.table-actions :deep(.el-dropdown) {
  margin-left: 0;
}
.table-actions :deep(.el-dropdown) {
  display: inline-flex;
  align-items: center;
}
.dw {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
}
.dw__hd {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex: 0 0 auto;
  min-width: 0;
  padding-bottom: var(--s4);
  border-bottom: 1px solid var(--bd);
}
.dw__ttl {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--s2);
  min-width: 0;
  margin-right: auto;
}
.dw__name {
  min-width: 0;
  max-width: 360px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dw__actions {
  flex: 0 0 auto;
  justify-content: flex-end;
}
.dw__bd {
  flex: 1;
  min-height: 0;
  padding: var(--s4) var(--s1) var(--s2) 0;
  overflow: auto;
  scrollbar-gutter: stable;
}
.diagnostic {
  margin-bottom: var(--s5);
}
.diagnostic__hd {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--s2);
  margin-bottom: var(--s2);
}
.diagnostic__hd span {
  color: var(--t3);
  font-size: 12.5px;
}
.diagnostic__msg {
  margin: 0;
  padding: 10px 12px;
  overflow-wrap: anywhere;
  color: var(--red);
  background: var(--panel);
  border: 1px solid var(--red-line);
  border-radius: var(--r-sm);
  font-family: var(--mono);
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre-wrap;
}
.setting-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  align-items: start;
  gap: 0 var(--s4);
}
.unavailable {
  display: flex;
  align-items: center;
  min-height: var(--ctl-h);
  color: var(--t3);
  font-size: 13px;
}
.rule-list {
  display: grid;
  gap: var(--s3);
}
.rule-card {
  min-width: 0;
  padding: var(--s4);
  background: var(--panel-soft);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.rule-card__hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s3);
  margin-bottom: var(--s3);
}
.rule-card__title {
  display: flex;
  align-items: center;
  gap: var(--s3);
  min-width: 0;
}
.rule-card__title > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.rule-card__title strong {
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 600;
}
.rule-card__title > div > span {
  overflow: hidden;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rule-list__actions {
  margin-top: var(--s3);
}
.rule-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s4);
  padding: var(--s4);
  background: var(--panel-soft);
  border: 1px dashed var(--bd-strong);
  border-radius: var(--r-md);
}
.rule-empty strong {
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 600;
}
.rule-empty p {
  margin: 4px 0 0;
}
.version-note {
  margin-bottom: var(--s3);
}

@media (max-width: 900px) {
  .dw__name {
    max-width: 100%;
  }
  .setting-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .rule-empty {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
