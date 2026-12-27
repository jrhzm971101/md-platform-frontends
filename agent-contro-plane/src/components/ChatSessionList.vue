<script setup lang="ts">
/*
 * 对话页左侧的「最近会话」。
 *
 * <h2>一、这一栏回答什么问题</h2>
 * 「我刚才是跟它聊到哪了」——在页面上聊过、在企微里聊过、飞书里聊过的，
 * 只要服务过同一个 agent，就都在这张清单里。点一条即**接着那条会话继续**：
 * 会话键与生效用户原样传回 chat 接口，于是落到同一个记忆分区
 * （框架按 (userId, sessionId) 分区，见后端 ChatStreamService 的注释）。
 *
 * <h2>二、为什么数据源是 /api/sessions，但只取可回放会话</h2>
 * 状态存储的清单只有"还有记忆的"会话（记忆可能被清、也可能这个 agent 没开状态存储），
 * 而这里要回答的是"它被聊过哪些次、并且点进去能恢复上下文"。run 表按
 * (user_id, session_id) 聚合并给出完整历史口径，后端再用 hasSnapshot=true 要求存在
 * agent_state/0，或最近一次 run 仍在运行（此时快照尚未落盘）；会话记录页用同一接口
 * 但不传该条件，仍保留取消和失败的执行事实。
 *
 * <h2>三、为什么把 userId 也显示出来</h2>
 * 因为同一个 agent 会被很多个人聊。只显示 sessionId 的话，两条
 * "single-xxx-2026-09-29" 看起来一模一样，而它们其实是两个人的上下文 ——
 * 点错一条就是把话说给了另一个人（下文会续进对方的记忆里）。这栏里唯一能防住这件事的
 * 信息就是那个 userId，所以它必须在。
 */
import { computed, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  archiveSession,
  deleteSession,
  fetchSessions,
  renameSession,
  type SessionRow,
} from '@/api/sessions';
import { ElMessage, ElMessageBox } from 'element-plus';
import { queryKeys } from '@/lib/queryKeys';
import { ellipsizeMiddle, formatRelative } from '@/lib/format';
import { userFacingErrorMessage } from '@/lib/userFacingError';
import {
  baselineSeenAt,
  isRunningStatus,
  sessionIndicator,
  type SessionIndicator,
} from '@/features/chat/sessionIndicators';

const props = defineProps<{
  agentId: string;
  /** 当前打开的会话（后端回执的值），用来高亮那一行；还没聊过时都是空串。 */
  activeUserId: string;
  activeSessionId: string;
  /** 当前页面里这个会话正在发送/等待后台恢复，用于在列表刷新前立即显示转圈。 */
  activeRunning?: boolean;
}>();

const emit = defineEmits<{
  select: [userId: string, sessionId: string];
  archived: [userId: string, sessionId: string];
  deleted: [userId: string, sessionId: string];
}>();

/*
 * 一次拉多少条。
 *
 * 不翻页：这一栏要的是"最近几条"，不是"全部会话"——要找完整历史有会话记录页
 * （那里才有时间窗、来源、关键字与分页）。多给一点余量（50 而不是 10）
 * 是因为它不占额外开销：后端本来就把 run 表整表聚合出来，分页在内存里做。
 */
const FETCH_LIMIT = 50;

/* 整族失效时的前缀，与 queryKeys.sessions 的第一段必须一致（那里已经收敛成一个常量）。 */
const listQuery = computed(() => ({
  agentId: props.agentId,
  source: '',
  from: null,
  to: null,
  keyword: '',
  hasState: null,
  hasSnapshot: true,
  limit: FETCH_LIMIT,
  offset: 0,
}));

const queryClient = useQueryClient();
const { data, isLoading, error, refetch } = useQuery({
  queryKey: computed(() => queryKeys.sessions(listQuery.value)),
  queryFn: () => fetchSessions(listQuery.value),
  /*
   * agentId 还没定下来时不查（裸 /chat 会在列表到位后自动选第一个 agent）。
   * 不挡的话会先按"全部 agent"查一次，拿到一堆不属于这一栏的会话，
   * 而且那次结果还会被缓存下来。
   */
  enabled: () => Boolean(props.agentId),
  // 有运行中的会话时 2 秒刷新一次；全部空闲时低频兜底，发现定时任务或其它页面启动的 run。
  refetchInterval: (query) => {
    const items = query.state.data?.items ?? [];
    return props.activeRunning || items.some((row) => isRunningStatus(row.latestStatus))
      ? 2_000
      : 10_000;
  },
});

const rows = computed<SessionRow[]>(() => data.value?.items ?? []);
const loadError = computed(() =>
  error.value ? String(error.value.message ?? error.value) : '',
);

/** 是不是当前打开的那条。userId 与 sessionId 要**同时**相等 —— 单看 sessionId 会误判。 */
function isActive(row: SessionRow): boolean {
  return row.userId === props.activeUserId && row.sessionId === props.activeSessionId;
}

const SEEN_PREFIX = 'md.chat.session-seen.v1';
const seenByRow = ref<Record<string, number>>({});
const enteredRows = new Set<string>();

function rowKey(row: SessionRow): string {
  return `${props.agentId}\u0000${row.userId ?? ''}\u0000${row.sessionId}`;
}

function storageKey(row: SessionRow): string {
  return `${SEEN_PREFIX}:${encodeURIComponent(rowKey(row))}`;
}

function readSeen(row: SessionRow): number | null {
  try {
    const value = Number(window.localStorage.getItem(storageKey(row)));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function saveSeen(row: SessionRow, value: number): void {
  const key = rowKey(row);
  seenByRow.value = { ...seenByRow.value, [key]: value };
  try {
    window.localStorage.setItem(storageKey(row), String(value));
  } catch {
    // 浏览器禁用本地存储时仍保留本页内存态，不影响本次会话状态展示。
  }
}

function markSeen(row: SessionRow): void {
  saveSeen(row, baselineSeenAt(row));
}

function selectRow(row: SessionRow): void {
  closeMenu();
  markSeen(row);
  emit('select', row.userId ?? '', row.sessionId);
}

function indicator(row: SessionRow): SessionIndicator {
  const active = isActive(row) && Boolean(props.activeRunning);
  return sessionIndicator(row, active, seenByRow.value[rowKey(row)]);
}

function titleOf(row: SessionRow): string {
  const title = row.title?.trim();
  return title || '未命名会话';
}

const menu = ref<{ x: number; y: number; row: SessionRow } | null>(null);

function openMenu(event: MouseEvent, row: SessionRow): void {
  const width = 168;
  const height = 132;
  menu.value = {
    x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
    row,
  };
}

function closeMenu(): void {
  menu.value = null;
}

async function rename(row: SessionRow): Promise<void> {
  const current = titleOf(row);
  closeMenu();
  let value: string;
  try {
    const result = await ElMessageBox.prompt('输入一个方便辨认的会话名称', '重命名会话', {
      confirmButtonText: '保存',
      cancelButtonText: '取消',
      inputValue: current === '未命名会话' ? '' : current,
      inputPlaceholder: '例如：排查 Pod 重启原因',
      inputValidator: (input) => {
        const text = String(input ?? '').trim();
        if (!text) return '会话名称不能为空';
        if ([...text].length > 60) return '会话名称不能超过 60 个字符';
        return true;
      },
    });
    value = result.value.trim();
  } catch {
    return;
  }
  try {
    await renameSession(row.userId, row.sessionId, value);
    queryClient.setQueriesData({ queryKey: queryKeys.sessionsList }, (old: unknown) => {
      if (!old || typeof old !== 'object' || !('items' in old)) return old;
      const page = old as { items: SessionRow[] };
      return {
        ...page,
        items: page.items.map((item) =>
          item.sessionId === row.sessionId && (item.userId ?? null) === (row.userId ?? null)
            ? { ...item, title: value }
            : item),
      };
    });
    await refetch();
    ElMessage.success('会话已重命名');
  } catch (cause) {
    ElMessage.error(userFacingErrorMessage(cause));
  }
}

async function archive(row: SessionRow): Promise<void> {
  closeMenu();
  try {
    await ElMessageBox.confirm(
      '归档后不再出现在最近会话中，但聊天记录、执行链路和记忆仍然保留。',
      '归档会话',
      { confirmButtonText: '归档', cancelButtonText: '取消', type: 'info' },
    );
  } catch {
    return;
  }
  try {
    await archiveSession(row.userId, row.sessionId);
    queryClient.setQueriesData({ queryKey: queryKeys.sessionsList }, (old: unknown) => {
      if (!old || typeof old !== 'object' || !('items' in old)) return old;
      const page = old as { items: SessionRow[] };
      return {
        ...page,
        items: page.items.filter((item) =>
          item.sessionId !== row.sessionId
          || (item.userId ?? null) !== (row.userId ?? null)),
      };
    });
    await refetch();
    if (isActive(row)) emit('archived', row.userId ?? '', row.sessionId);
    ElMessage.success('会话已归档');
  } catch (cause) {
    ElMessage.error(userFacingErrorMessage(cause));
  }
}

async function remove(row: SessionRow): Promise<void> {
  closeMenu();
  try {
    await ElMessageBox.confirm(
      '删除后不可恢复，将同时清除该会话的对话、执行链路、记忆状态和产物。',
      '删除会话',
      {
        confirmButtonText: '永久删除',
        cancelButtonText: '取消',
        type: 'warning',
        confirmButtonClass: 'el-button--danger',
      },
    );
  } catch {
    return;
  }
  try {
    await deleteSession(row.userId, row.sessionId);
    queryClient.setQueriesData({ queryKey: queryKeys.sessionsList }, (old: unknown) => {
      if (!old || typeof old !== 'object' || !('items' in old)) return old;
      const page = old as { items: SessionRow[] };
      return {
        ...page,
        items: page.items.filter((item) =>
          item.sessionId !== row.sessionId
          || (item.userId ?? null) !== (row.userId ?? null)),
      };
    });
    await refetch();
    if (isActive(row)) emit('deleted', row.userId ?? '', row.sessionId);
    ElMessage.success('会话已删除');
  } catch (cause) {
    ElMessage.error(userFacingErrorMessage(cause));
  }
}

/*
 * 第一次看到一条会话时建立已读基线：
 * - 历史已完成项写它的 endedAt，升级后不集体冒红点；
 * - 正在运行的项写 startedAt/lastMs，后续 endedAt 更晚时就能成为未读。
 */
watch(rows, (list) => {
  let changed = false;
  const next = { ...seenByRow.value };
  for (const row of list) {
    const key = rowKey(row);
    if (typeof next[key] === 'number') continue;
    const stored = readSeen(row);
    next[key] = stored ?? baselineSeenAt(row);
    if (stored === null) {
      try {
        window.localStorage.setItem(storageKey(row), String(next[key]));
      } catch {
        // 同上，内存态足够支持当前页面。
      }
    }
    changed = true;
  }
  if (changed) seenByRow.value = next;
}, { immediate: true });

watch(() => props.activeRunning, (running) => {
  if (!running) return;
  const active = rows.value.find((row) => isActive(row));
  if (active) markSeen(active);
});

/*
 * 通过路由、审批回跳等方式打开会话时也视为“已进入”一次。
 * 只在进入键第一次出现时写基线；同一会话后来从 running 变为 done，不会再被这里清掉红点。
 */
watch([() => props.activeUserId, () => props.activeSessionId, rows], () => {
  const active = rows.value.find((row) => isActive(row));
  if (!active) return;
  const key = rowKey(active);
  if (enteredRows.has(key)) return;
  enteredRows.add(key);
  markSeen(active);
}, { immediate: true });
</script>

<template>
  <aside class="rail" aria-label="最近会话">
    <div class="rail__hd">
      <b>最近会话</b>
      <span v-if="rows.length" class="rail__n">{{ rows.length }}</span>
    </div>
    <p v-if="!agentId" class="rail__msg">先选一个 agent</p>
    <p v-else-if="isLoading" class="rail__msg">加载中…</p>
    <p v-else-if="loadError" class="rail__msg rail__msg--err">{{ loadError }}</p>
    <p v-else-if="!rows.length" class="rail__msg">这个 agent 还没有会话记录</p>

    <div v-else class="rail__list">
      <!--
        key 用 userId + sessionId 两段拼：sessionId 由各入口自己算，不保证跨用户唯一
        （群聊用 chatId、单聊用 userId），只用它做 key 会在撞车时复用错节点。
      -->
      <button
        v-for="row in rows"
        :key="`${row.userId ?? ''}#${row.sessionId}`"
        class="sc"
        :class="{ on: isActive(row) }"
        type="button"
        @click="selectRow(row)"
        @contextmenu.prevent="openMenu($event, row)"
      >
        <span class="sc__top">
          <!-- 记忆灯：绿=还有上下文，灰=没有（被清过，或这个 agent 没开状态存储） -->
          <span
            class="sc__dot"
            :class="{ 'sc__dot--mem': row.hasState }"
            :title="row.hasState ? '有记忆' : '无记忆'"
          />
          <span class="sc__title" :title="`${titleOf(row)}\n${row.sessionId}`">
            {{ titleOf(row) }}
          </span>
          <span
            v-if="indicator(row) === 'running'"
            class="sc__running"
            role="status"
            aria-label="会话运行中"
            title="正在运行"
          />
          <span
            v-else-if="indicator(row) === 'done'"
            class="sc__unread"
            role="status"
            aria-label="会话已完成，有新结果"
            title="有新结果"
          />
        </span>
        <span class="sc__sub">
          <span>{{ formatRelative(row.lastMs) }}</span>
          <span class="sc__sep">·</span>
          <span>{{ row.runs }} 次</span>
          <template v-if="row.userId">
            <span class="sc__sep">·</span>
            <span class="sc__user" :title="row.userId">{{ ellipsizeMiddle(row.userId, 5, 4) }}</span>
          </template>
        </span>
      </button>
    </div>
  </aside>

  <Teleport to="body">
    <template v-if="menu">
      <div class="sc-menu-mask" @pointerdown="closeMenu" @contextmenu.prevent="closeMenu" />
      <div
        class="sc-menu"
        role="menu"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @pointerdown.stop
      >
        <button type="button" role="menuitem" @click="rename(menu.row)">重命名</button>
        <button
          type="button"
          role="menuitem"
          :disabled="isActive(menu.row) && activeRunning"
          @click="archive(menu.row)"
        >
          归档会话
        </button>
        <button
          type="button"
          role="menuitem"
          class="danger"
          :disabled="isActive(menu.row) && activeRunning"
          @click="remove(menu.row)"
        >
          删除会话
        </button>
      </div>
    </template>
  </Teleport>
</template>

<style scoped>
.rail {
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
  width: 264px;
  min-height: 0;
  padding: var(--s5) var(--s3) var(--s3);
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  box-shadow: var(--sh-card);
}
.rail__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
  padding: 0 var(--s2);
}
.rail__hd b {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--t1);
}
/* 条数做成一个小胶囊：它和右侧「共 X 条」的表格口径一致，都是"这一栏里有多少" */
.rail__n {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--panel-tint);
  color: var(--t3);
  font-family: var(--mono);
  font-size: 11px;
}
.rail__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  /* 右移 4px 给滚动条让位：不给的话最后一条的右边框会贴着滚动条 */
  padding-right: 4px;
}
.rail__msg {
  margin: var(--s3) var(--s2);
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.6;
}
.rail__msg--err {
  color: var(--red);
}

/* ---------- 一条会话 ---------- */
.sc {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 9px 10px;
  margin-bottom: 2px;
  border: 1px solid transparent;
  border-radius: var(--r-md);
  background: none;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--dur) var(--ease), border-color var(--dur) var(--ease);
}
.sc:hover {
  background: var(--panel-soft);
  border-color: var(--bd);
}
/* 当前打开的那条：浅紫底 + 浅紫描边，与侧栏导航选中态同一套语言 */
.sc.on {
  background: var(--pri-soft);
  border-color: var(--pri-line);
}
.sc__top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.sc__dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dot-wait);
}
.sc__dot--mem {
  background: var(--dot-ok);
}
.sc__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--t1);
  font-size: 13px;
  font-weight: 550;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sc__running,
.sc__unread {
  flex: 0 0 auto;
  border-radius: 50%;
}
.sc__running {
  width: 12px;
  height: 12px;
  border: 2px solid var(--bd-strong);
  border-top-color: var(--pri);
  animation: session-spin 0.8s linear infinite;
}
.sc__unread {
  width: 7px;
  height: 7px;
  margin-right: 2px;
  background: var(--red);
  box-shadow: 0 0 0 2px var(--panel);
}
@keyframes session-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .sc__running {
    animation-duration: 2.4s;
  }
}
.sc.on .sc__title {
  color: var(--pri-ink);
}
.sc__sub {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding-left: 12px;
  color: var(--t3);
  font-size: 11.5px;
}
.sc__sep {
  color: var(--bd-strong);
}
.sc__user {
  overflow: hidden;
  font-family: var(--mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sc-menu-mask {
  position: fixed;
  inset: 0;
  z-index: 3990;
}
.sc-menu {
  position: fixed;
  z-index: 3991;
  min-width: 124px;
  padding: 5px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel);
  box-shadow: var(--sh-pop);
}
.sc-menu button {
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t1);
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.sc-menu button:hover {
  background: var(--panel-soft);
}
.sc-menu button:disabled {
  color: var(--t3);
  cursor: not-allowed;
  opacity: 0.55;
}
.sc-menu button.danger {
  color: var(--red);
}
.sc-menu button.danger:hover {
  background: var(--red-soft, #fff1f0);
}

/*
 * 窄窗口下整栏收起。它是"辅助导航"而不是主内容：宽度不够时优先保住对话本身，
 * 而且 264px 从一条 1440px 的窗口里拿走后，正文气泡会被折成很多行。
 */
@media (max-width: 1080px) {
  .rail {
    display: none;
  }
}
</style>
