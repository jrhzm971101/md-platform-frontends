<script setup lang="ts">
/*
 * 定时推送报表：把模板按周期推给固定的人。
 *
 * 这一页只做「开关 + 立即运行」，周期本身需要改模板与时间点时走推送任务的后端配置。
 * 「立即运行」是刻意保留的：新配的推送任务没人愿意等到明天早上才知道配错了。
 */
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import { fetchReportSchedules, runScheduleNow, toggleSchedule } from '@/api/reports';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { formatDateTime, formatRelative } from '@/lib/format';
import { CHANNEL_TEXT, REPORT_STATUS_TEXT } from '@/lib/reports';
import { usePerms } from '@/app/usePerms';
import type { Channel, ReportSchedule } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import TableCard from '@/components/ui/TableCard.vue';
import MetricCard from '@/components/ui/MetricCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import type { BadgeVariant } from '@/components/ui/types';

const router = useRouter();
const queryClient = useQueryClient();
const { can } = usePerms();
const editable = computed(() => can('report.config'));

const { data, isLoading } = useQuery({
  queryKey: computed(() => queryKeys.reportSchedules()),
  queryFn: () => fetchReportSchedules(scope.value.project),
});

const list = computed(() => data.value ?? []);

/*
 * 状态 → 色。状态点与徽标共用一份映射：两者表达的必须是同一个「好/坏」判断，
 * 分开写迟早出现「点是绿的、徽标是红的」。
 */
const STATUS_TONE: Record<NonNullable<ReportSchedule['lastStatus']>, 'ok' | 'err' | 'run'> = {
  success: 'ok',
  failed: 'err',
  running: 'run',
};

/*
 * 状态点在「运行中」用琥珀色（run），但徽标没有 run 这一档 ——
 * 徽标色板是 ok/warn/err/info，运行中算「进行中」而不是「警告」，
 * 所以映射到 info 而不是 warn。
 */
const STATUS_BADGE: Record<NonNullable<ReportSchedule['lastStatus']>, BadgeVariant> = {
  success: 'ok',
  failed: 'err',
  running: 'info',
};

/** el-table 插槽 row 是 any，下标 Record 会命中 TS7053，收口成有类型的取值函数。 */
const lastTone = (row: ReportSchedule) => STATUS_TONE[row.lastStatus ?? 'running'];
const lastText = (row: ReportSchedule) => REPORT_STATUS_TEXT[row.lastStatus ?? 'running'];
const lastVariant = (row: ReportSchedule) => STATUS_BADGE[row.lastStatus ?? 'running'];

/* ---------------- 概览 ---------------- */
const enabledCount = computed(() => list.value.filter((item) => item.enabled).length);
const failedCount = computed(() => list.value.filter((item) => item.lastStatus === 'failed').length);

/** 今日待推送：nextRunAt 落在今天且已启用的任务。 */
const todayCount = computed(() => {
  const today = new Date().toDateString();
  return list.value.filter((item) => item.enabled && new Date(item.nextRunAt).toDateString() === today)
    .length;
});

const dailyCount = computed(() => list.value.filter((item) => item.cycle === '每日').length);

/* ---------------- 筛选 ---------------- */
const cycle = ref<'all' | '每日' | '每周' | '每月'>('all');
const channel = ref<'all' | Channel>('all');
const keyword = ref('');

const cycleChips = computed(() => [
  { key: 'all', label: '全部周期', count: list.value.length },
  ...(['每日', '每周', '每月'] as const).map((item) => ({
    key: item,
    label: item,
    count: list.value.filter((schedule) => schedule.cycle === item).length,
  })),
]);

const visible = computed(() => {
  const text = keyword.value.trim().toLowerCase();
  return list.value.filter((item) => {
    if (cycle.value !== 'all' && item.cycle !== cycle.value) return false;
    if (channel.value !== 'all' && !item.channels.includes(channel.value)) return false;
    if (!text) return true;
    return `${item.name} ${item.templateName} ${item.receivers.join(' ')}`
      .toLowerCase()
      .includes(text);
  });
});

const isFiltered = computed(() => Boolean(keyword.value || cycle.value !== 'all' || channel.value !== 'all'));

function reset() {
  cycle.value = 'all';
  channel.value = 'all';
  keyword.value = '';
}

/* ---------------- 启停 ---------------- */
const togglingId = ref<number | null>(null);

const toggleMutation = useMutation({
  mutationFn: ({ id, value }: { id: number; value: boolean }) => toggleSchedule(id, value),
  onMutate: ({ id }) => {
    togglingId.value = id;
  },
  onSuccess: (schedule) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.reportSchedules() });
    ElMessage.success(`「${schedule.name}」已${schedule.enabled ? '启用' : '暂停'}`);
  },
  onError: (error: Error) => ElMessage.error(error.message),
  onSettled: () => {
    togglingId.value = null;
  },
});

/* ---------------- 立即运行 ---------------- */
const runningId = ref<number | null>(null);

const runMutation = useMutation({
  mutationFn: (id: number) => runScheduleNow(id),
  onMutate: (id) => {
    runningId.value = id;
  },
  onSuccess: (record) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.reportSchedules() });
    queryClient.invalidateQueries({ queryKey: queryKeys.reportHistory() });
    ElMessage.success(`已生成「${record.title}」，可在历史报表里下载`);
  },
  onError: (error: Error) => ElMessage.error(error.message),
  onSettled: () => {
    runningId.value = null;
  },
});

async function runNow(schedule: ReportSchedule) {
  try {
    await ElMessageBox.confirm(
      `会立刻按「${schedule.templateName}」生成一份报表并推送给 ${schedule.receivers.length} 个接收人，原定周期的下一次推送不受影响。`,
      `立即运行「${schedule.name}」`,
      { confirmButtonText: '立即运行', cancelButtonText: '取消' },
    );
    runMutation.mutate(schedule.id);
  } catch {
    // 用户取消
  }
}

const CHANNEL_OPTIONS: Array<{ value: 'all' | Channel; label: string }> = [
  { value: 'all', label: '全部渠道' },
  { value: 'WECOM', label: CHANNEL_TEXT.WECOM },
  { value: 'EMAIL', label: CHANNEL_TEXT.EMAIL },
  { value: 'INNER_MSG', label: CHANNEL_TEXT.INNER_MSG },
];

const channelText = (item: Channel) => CHANNEL_TEXT[item];
</script>

<template>
  <PageHeader
    title="定时推送报表"
    subtitle="按周期自动生成并推送的报表任务。任务绑定模板，改内容改模板、改周期改任务。"
  >
    <template #actions>
      <el-button @click="router.push('/reports/templates')">报表模板</el-button>
      <el-button type="primary" @click="router.push('/reports/history')">推送记录</el-button>
    </template>
  </PageHeader>

  <div class="grid-metrics mb">
    <MetricCard
      label="启用中任务"
      :value="String(enabledCount)"
      :badge="{ text: enabledCount > 0 ? '推送中' : '全部暂停', variant: enabledCount > 0 ? 'ok' : 'off' }"
      :footer="`共 ${list.length} 个推送任务`"
    />
    <MetricCard
      label="今日待推送"
      :value="String(todayCount)"
      :badge="{ text: `${dailyCount} 个日度任务`, variant: 'neutral' }"
      footer="按任务配置的时点逐个触发"
    />
    <MetricCard
      label="上次推送失败"
      :value="String(failedCount)"
      :badge="{ text: failedCount > 0 ? '需处理' : '无异常', variant: failedCount > 0 ? 'err' : 'ok' }"
      footer="失败原因可在历史报表里查看"
    />
  </div>

  <FilterBar :result="{ count: visible.length, total: list.length, noun: '个任务' }">
    <template #chips>
      <FilterChips v-model="cycle" :items="cycleChips" />
    </template>

    <FilterField label="关键字" width="240px">
      <el-input v-model="keyword" clearable placeholder="任务名 / 模板名 / 接收人" />
    </FilterField>
    <FilterField label="推送渠道" width="140px">
      <el-select v-model="channel">
        <el-option v-for="item in CHANNEL_OPTIONS" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
    </FilterField>

    <template #actions>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
    </template>
  </FilterBar>

  <TableCard title="推送任务" :count="visible.length" :loading="isLoading">
    <EmptyState
      v-if="visible.length === 0"
      inset
      title="没有符合条件的推送任务"
      hint="换个周期或关键字再看；新建任务需要先有可用的报表模板。"
    >
      <template #action>
        <el-button @click="router.push('/reports/templates')">去看报表模板</el-button>
      </template>
    </EmptyState>

    <el-table v-else :data="visible">
      <el-table-column label="ID" width="72" align="right">
        <template #default="{ row }"><span class="mono">#{{ row.id }}</span></template>
      </el-table-column>

      <el-table-column label="任务名称" min-width="230">
        <template #default="{ row }">
          <div class="strong">{{ row.name }}</div>
          <div class="cell-sub">{{ row.templateName }}</div>
        </template>
      </el-table-column>

      <el-table-column label="周期" width="128">
        <template #default="{ row }">
          <div class="row inline">
            <span class="tag-chip">{{ row.cycle }}</span>
            <span class="mono">{{ row.at }}</span>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="接收人" min-width="180">
        <template #default="{ row }">
          <div class="ellip">{{ row.receivers.join('、') }}</div>
          <div class="cell-sub">{{ row.receivers.length }} 个接收人 / 组</div>
        </template>
      </el-table-column>

      <el-table-column label="渠道" width="170">
        <template #default="{ row }">
          <div class="row tight wrap">
            <AppBadge v-for="item in row.channels" :key="item" variant="neutral">
              {{ channelText(item) }}
            </AppBadge>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="下次运行" width="140">
        <template #default="{ row }">
          <span :class="{ dim: !row.enabled }">{{ formatDateTime(row.nextRunAt) }}</span>
          <div class="cell-sub">{{ formatRelative(row.nextRunAt) }}</div>
        </template>
      </el-table-column>

      <el-table-column label="上次运行" width="164">
        <template #default="{ row }">
          <div v-if="row.lastRunAt" class="row inline">
            <StatusDot :tone="lastTone(row)" :pulse="row.lastStatus === 'running'" />
            <span>{{ formatRelative(row.lastRunAt) }}</span>
          </div>
          <div v-else class="dim">从未运行</div>
          <div class="cell-sub">
            <AppBadge v-if="row.lastStatus" :variant="lastVariant(row)">
              {{ lastText(row) }}
            </AppBadge>
            <span v-else class="hint">无记录</span>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="启用" width="76">
        <template #default="{ row }">
          <el-switch
            :model-value="row.enabled"
            :disabled="!editable || togglingId === row.id"
            @update:model-value="(v: any) => toggleMutation.mutate({ id: row.id, value: Boolean(v) })"
          />
        </template>
      </el-table-column>

      <el-table-column label="操作" width="140" fixed="right">
        <template #default="{ row }">
          <div class="ops">
            <el-button text :loading="runningId === row.id" :disabled="!editable" @click="runNow(row)">
              立即运行
            </el-button>
            <el-button text @click="router.push({ path: '/reports/history', query: { kw: row.templateName } })">
              记录
            </el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <template #footer>
      任务暂停后不再自动触发，但历史推送记录会保留；失败的任务会在下次触发时自动重试一次。
    </template>
  </TableCard>
</template>

<style scoped>
.cell-sub {
  margin-top: 3px;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.5;
}
.ellip {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dim {
  color: var(--t3);
}
.ops {
  display: flex;
  align-items: center;
  gap: 2px;
}
</style>
