<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import { batchCloseAlerts, closeAlert, fetchAlerts } from '@/api/alerts';
import { fetchAiAnalysis } from '@/api/ai';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { formatDateTime, formatRelative } from '@/lib/format';
import { currentLogin } from '@/lib/session';
import type { AlertEvent, AlertLevel } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import LevelBadge from '@/components/ui/LevelBadge.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import AlertDetailDrawer from '@/components/AlertDetailDrawer.vue';
import AiAnalysisDialog from '@/components/AiAnalysisDialog.vue';

const route = useRoute();
const queryClient = useQueryClient();

const { data, isLoading } = useQuery({
  queryKey: computed(() => queryKeys.alerts()),
  queryFn: () => fetchAlerts(scope.value.project),
});

const list = computed(() => data.value ?? []);

/* ---------------- 页签 ---------------- */
const tab = ref<'ACTIVE' | 'ALL' | 'MUTED'>('ACTIVE');
const level = ref<'all' | AlertLevel>('all');
const keyword = ref('');

watch(
  () => route.query.kw,
  (value) => {
    if (typeof value === 'string' && value) keyword.value = value;
  },
  { immediate: true },
);

const countBy = (status: AlertEvent['status']) => list.value.filter((item) => item.status === status).length;

const tabs = computed(() => [
  { key: 'ACTIVE', label: '活动告警', count: countBy('ACTIVE') },
  { key: 'ALL', label: '全量告警', count: list.value.length },
  { key: 'MUTED', label: '已屏蔽告警', count: countBy('MUTED') },
]);

const levelChips = computed(() => [
  { key: 'all', label: '全部级别', count: scoped.value.length },
  { key: 'P0', label: 'P0', count: scoped.value.filter((item) => item.level === 'P0').length },
  { key: 'P1', label: 'P1', count: scoped.value.filter((item) => item.level === 'P1').length },
  { key: 'P2', label: 'P2', count: scoped.value.filter((item) => item.level === 'P2').length },
  { key: 'P3', label: 'P3', count: scoped.value.filter((item) => item.level === 'P3').length },
]);

/** 先按页签过滤，级别 chips 的计数也基于这一层，避免切页签时数字对不上。 */
const scoped = computed(() =>
  tab.value === 'ALL'
    ? list.value.filter((item) => item.status !== 'MUTED')
    : list.value.filter((item) => item.status === tab.value),
);

const visible = computed(() => {
  const text = keyword.value.trim().toLowerCase();
  return scoped.value.filter((item) => {
    if (level.value !== 'all' && item.level !== level.value) return false;
    if (!text) return true;
    return `${item.ruleName} ${item.summary} #${item.id}`.toLowerCase().includes(text);
  });
});

const isFiltered = computed(() => Boolean(keyword.value || level.value !== 'all'));

function reset() {
  level.value = 'all';
  keyword.value = '';
}

/* ---------------- 多选与批量 ---------------- */
const selected = ref<AlertEvent[]>([]);

const selectable = computed(() => visible.value.filter((item) => item.status === 'ACTIVE'));
const allSelected = computed(
  () => selectable.value.length > 0 && selected.value.length === selectable.value.length,
);

function toggleAll(checked: boolean) {
  selected.value = checked ? [...selectable.value] : [];
}

// 切页签 / 改筛选后旧的选择可能已经不在列表里，清掉以免批量操作打空。
watch([tab, level, keyword], () => (selected.value = []));

const batchMutation = useMutation({
  mutationFn: (ids: number[]) => batchCloseAlerts(ids, currentLogin.value),
  onSuccess: (count) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.alerts() });
    queryClient.invalidateQueries({ queryKey: queryKeys.monitor() });
    ElMessage.success(`已清除 ${count} 条告警`);
    selected.value = [];
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

async function batchClose() {
  try {
    await ElMessageBox.confirm(
      `确认清除选中的 ${selected.value.length} 条告警？清除后会记入操作审计。`,
      '批量清除',
      { confirmButtonText: '清除', cancelButtonText: '取消', type: 'warning' },
    );
    batchMutation.mutate(selected.value.map((item) => item.id));
  } catch {
    // 用户取消
  }
}

/** 批量 AI 分析：串行拉取，避免一次打几十个请求把后端和弹窗都冲垮。 */
const batchAiLoading = ref(false);

async function batchAnalyze() {
  const targets = selected.value.filter((item) => !item.aiAnalyzed);
  if (targets.length === 0) {
    ElMessage.info('选中的告警都已做过归因分析');
    return;
  }
  batchAiLoading.value = true;
  try {
    for (const item of targets) {
      await fetchAiAnalysis(item.id);
    }
    ElMessage.success(`已生成 ${targets.length} 条归因结论`);
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    batchAiLoading.value = false;
  }
}

/* ---------------- 详情与 AI ---------------- */
const drawerOpen = ref(false);
const active = ref<AlertEvent | null>(null);
const aiOpen = ref(false);
const aiAlertId = ref<number | null>(null);

function openDetail(row: AlertEvent) {
  active.value = row;
  drawerOpen.value = true;
}

function openAi(row: AlertEvent) {
  aiAlertId.value = row.id;
  aiOpen.value = true;
}

const closeMutation = useMutation({
  mutationFn: (payload: { id: number; resolution: string }) =>
    closeAlert(payload.id, payload.resolution, currentLogin.value),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.alerts() });
    queryClient.invalidateQueries({ queryKey: queryKeys.monitor() });
    ElMessage.success('告警已清除');
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

/**
 * 行内清除。closeAlert 要求带处置结论（空结论后端会拒），
 * 所以用 prompt 收结论；confirm 只能拿回一个布尔值，写不了结论。
 */
async function closeOne(row: AlertEvent) {
  try {
    const { value } = await ElMessageBox.prompt(
      `清除告警 #${row.id}「${row.ruleName}」？结论会记入处置记录。`,
      '清除告警',
      {
        confirmButtonText: '清除',
        cancelButtonText: '取消',
        inputPlaceholder: '例如：通道已恢复，非代码问题',
        inputValidator: (text: string) => (text.trim() ? true : '必须填写处置结论'),
        type: 'warning',
      },
    );
    closeMutation.mutate({ id: row.id, resolution: value });
  } catch {
    // 用户取消
  }
}

function statusText(row: AlertEvent) {
  if (row.status === 'ACTIVE') return '活动';
  if (row.status === 'MUTED') return '已屏蔽';
  return '已关闭';
}
</script>

<template>
  <PageHeader
    title="数据异常报警"
    subtitle="同一规则在短时间内的重复触发会累加命中次数，而不是生成新事件 —— 这样列表里看到的是「几个问题」而不是「几次抖动」。"
  >
    <template #actions>
      <el-button :loading="batchAiLoading" :disabled="selected.length === 0" @click="batchAnalyze">
        批量 AI 分析
      </el-button>
      <el-button type="danger" :loading="batchMutation.isPending.value" :disabled="selected.length === 0" @click="batchClose">
        批量清除
      </el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total: scoped.length, noun: '条告警' }">
    <template #chips>
      <div class="tabs">
        <button
          v-for="item in tabs"
          :key="item.key"
          type="button"
          class="tab"
          :class="{ on: tab === item.key }"
          @click="tab = item.key as typeof tab"
        >
          {{ item.label }}
          <span class="tab__n">{{ item.count }}</span>
        </button>
      </div>
      <div class="tabs__sep" />
      <FilterChips v-model="level" :items="levelChips" />
    </template>

    <FilterField label="关键字" width="300px">
      <el-input v-model="keyword" placeholder="规则名 / 异常简述 / 告警编号" clearable />
    </FilterField>
    <template #actions>
      <span v-if="selected.length" class="hint">已选 {{ selected.length }} 条</span>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
    </template>
  </FilterBar>

  <TableCard :title="tabs.find((item) => item.key === tab)?.label" :count="visible.length" :loading="isLoading">
    <template #actions>
      <span v-if="selected.length === 0" class="hint">勾选告警后可批量分析 / 清除</span>
      <el-button v-else text @click="selected = []">取消选择</el-button>
    </template>

    <EmptyState
      v-if="visible.length === 0"
      inset
      :title="tab === 'ACTIVE' ? '当前没有活动告警' : tab === 'MUTED' ? '没有已屏蔽的告警' : '没有符合条件的告警'"
      :hint="
        tab === 'ACTIVE'
          ? '所有规则都在阈值内。切到「全量告警」可以看到历史记录。'
          : '换个级别或清空关键字再看。'
      "
    >
      <template #action>
        <el-button @click="reset">重置筛选</el-button>
      </template>
    </EmptyState>

    <el-table v-else :data="visible" @row-click="openDetail">
      <el-table-column width="48" class-name="col-check" label-class-name="col-check">
        <template #header>
          <el-checkbox
            :model-value="allSelected"
            :indeterminate="selected.length > 0 && !allSelected"
            :disabled="selectable.length === 0"
            @change="(v: any) => toggleAll(Boolean(v))"
          />
        </template>
        <template #default="{ row }">
          <div @click.stop>
            <el-checkbox
              :model-value="selected.some((item) => item.id === row.id)"
              :disabled="row.status !== 'ACTIVE'"
              @change="(v: any) => (v ? selected.push(row) : (selected = selected.filter((i) => i.id !== row.id)))"
            />
          </div>
        </template>
      </el-table-column>

      <el-table-column label="ID" width="72" align="right">
        <template #default="{ row }"><span class="mono">#{{ row.id }}</span></template>
      </el-table-column>
      <el-table-column label="规则" min-width="210">
        <template #default="{ row }"><span class="strong">{{ row.ruleName }}</span></template>
      </el-table-column>
      <el-table-column label="级别" width="80">
        <template #default="{ row }"><LevelBadge :level="row.level" compact /></template>
      </el-table-column>
      <el-table-column label="异常简述" min-width="330">
        <template #default="{ row }">
          <div class="ellip">{{ row.summary }}</div>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="94">
        <template #default="{ row }">
          <span class="row inline">
            <StatusDot :tone="row.status === 'ACTIVE' ? 'err' : row.status === 'MUTED' ? 'wait' : 'ok'" :pulse="row.status === 'ACTIVE'" />
            {{ statusText(row) }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="次数" width="66" align="right">
        <template #default="{ row }"><span class="mono">{{ row.hitCount }}</span></template>
      </el-table-column>
      <el-table-column label="时间" width="150">
        <template #default="{ row }">
          <div>{{ formatRelative(row.lastSeenAt) }}</div>
          <div class="cell-sub">{{ formatDateTime(row.lastSeenAt) }}</div>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="232" fixed="right">
        <template #default="{ row }">
          <div class="ops" @click.stop>
            <el-button text @click="openAi(row)">
              AI 分析<span v-if="row.aiAnalyzed" class="done">✓</span>
            </el-button>
            <el-button text @click="openDetail(row)">详情</el-button>
            <el-button v-if="row.status === 'ACTIVE'" text class="danger" @click="closeOne(row)">清除</el-button>
            <AppBadge v-else variant="off">{{ row.status === 'MUTED' ? '已屏蔽' : '已关闭' }}</AppBadge>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <template #footer>
      「全量告警」不含已屏蔽项；已屏蔽的告警在屏蔽到期后会自动回到活动列表，不会丢失。
    </template>
  </TableCard>

  <AlertDetailDrawer
    v-model="drawerOpen"
    :alert="active"
    @analyze="(id: number) => { drawerOpen = false; aiAlertId = id; aiOpen = true }"
  />
  <AiAnalysisDialog v-model="aiOpen" :alert-id="aiAlertId" />
</template>

<style scoped>
.tabs {
  display: inline-flex;
  align-items: center;
  gap: var(--s1);
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 11px;
  border: none;
  border-radius: var(--r-md);
  background: none;
  color: var(--t2);
  font-family: inherit;
  font-size: 13.5px;
  cursor: pointer;
  transition: background-color var(--dur) var(--ease), color var(--dur) var(--ease);
}
.tab:hover {
  background: var(--panel-tint);
  color: var(--t1);
}
.tab.on {
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-weight: 600;
}
.tab__n {
  padding: 0 5px;
  border-radius: var(--r-xs);
  background: var(--panel-tint);
  color: var(--t3);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
}
.tab.on .tab__n {
  background: var(--panel);
  color: var(--pri-ink);
}
.tabs__sep {
  display: inline-block;
  width: 1px;
  height: 16px;
  margin: 0 var(--s3);
  background: var(--bd);
  vertical-align: middle;
}
.ellip {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.5;
}
.cell-sub {
  color: var(--t3);
  font-size: 12px;
}
.ops {
  display: flex;
  align-items: center;
  gap: 2px;
}
.ops .danger {
  color: var(--red);
}
.done {
  margin-left: 2px;
  color: var(--grn);
}
</style>
