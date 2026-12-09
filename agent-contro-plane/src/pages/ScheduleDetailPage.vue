<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessageBox } from 'element-plus';
import { listAgents, listPrompts } from '@/api/controlplane';
import {
  cancelScheduleRun,
  deleteSchedule,
  disableSchedule,
  enableSchedule,
  getSchedule,
  listScheduleRuns,
  pauseSchedule,
  resumeSchedule,
  runScheduleNow,
  type ScheduleRunStatus,
} from '@/api/schedules';
import ScheduleEditorDrawer from '@/components/schedules/ScheduleEditorDrawer.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import TableCard from '@/components/ui/TableCard.vue';
import DataPager from '@/components/ui/DataPager.vue';
import MetadataTable from '@/components/ui/MetadataTable.vue';
import type { KVItem } from '@/components/ui/types';
import { notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import {
  formatInterval,
  runStatusText,
  runStatusTone,
  scheduleTriggerText,
  stateText,
  stateTone,
} from '@/features/schedules/presentation';
import { formatDateTime, formatDuration, formatRelative } from '@/lib/format';
import { traceLink } from '@/lib/links';
import { queryKeys } from '@/lib/queryKeys';
import { usePageActive } from '@/lib/usePageActive';

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const pageActive = usePageActive();
const scheduleKey = computed(() => String(route.params.scheduleKey ?? ''));
const editorOpen = ref(false);
const runStatus = ref('');
const runPage = ref(1);
const runPageSize = ref(10);
watch(runStatus, () => {
  runPage.value = 1;
});

const scheduleQuery = useQuery({
  queryKey: computed(() => queryKeys.schedule(scheduleKey.value)),
  queryFn: () => getSchedule(scheduleKey.value),
  enabled: computed(() => pageActive.value && Boolean(scheduleKey.value)),
  refetchInterval: () => (pageActive.value ? 15_000 : false),
});

const runsQuery = useQuery({
  queryKey: computed(() => queryKeys.scheduleRuns(scheduleKey.value, {
    status: runStatus.value,
    limit: runPageSize.value,
    offset: (runPage.value - 1) * runPageSize.value,
  })),
  queryFn: () => listScheduleRuns(scheduleKey.value, {
    status: runStatus.value,
    limit: runPageSize.value,
    offset: (runPage.value - 1) * runPageSize.value,
  }),
  enabled: computed(() => pageActive.value && Boolean(scheduleKey.value)),
  refetchInterval: () => (pageActive.value ? 10_000 : false),
});

const { data: agents } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });
const { data: prompts } = useQuery({ queryKey: queryKeys.prompts, queryFn: listPrompts });
const schedule = computed(() => scheduleQuery.data.value ?? null);
const runs = computed(() => runsQuery.data.value?.items ?? []);
const runTotal = computed(() => runsQuery.data.value?.total ?? 0);

const sessionPolicyText = {
  SAME_DAY: '同一天共享上下文',
  PER_RUN: '每次独立上下文',
  STABLE: '始终同一会话',
} as const;

const concurrencyPolicyText = {
  SKIP: '上一次未结束时跳过',
  PARALLEL: '允许并行',
} as const;

const executionItems = computed<KVItem[]>(() => {
  const current = schedule.value;
  if (!current) return [];
  const agent = agents.value?.find((item) => item.agentName === current.agentName);
  return [
    {
      label: 'Agent',
      value: agent?.displayName ?? current.agentName,
      note: current.agentName,
    },
    {
      label: '触发规则',
      value: scheduleTriggerText(current),
      mono: true,
      note: current.scheduleMode === 'CRON' ? 'Cron 表达式' : '固定间隔触发',
    },
    { label: '时区', value: current.zoneId, mono: true },
    { label: '会话策略', value: sessionPolicyText[current.sessionPolicy] },
    { label: '并发策略', value: concurrencyPolicyText[current.concurrencyPolicy] },
    { label: '单次超时', value: formatInterval(current.runTimeoutMs), mono: true },
  ];
});

const invalidate = async () => {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.schedulesAll }),
    queryClient.invalidateQueries({ queryKey: queryKeys.schedule(scheduleKey.value) }),
    queryClient.invalidateQueries({ queryKey: ['schedules', scheduleKey.value, 'runs'] }),
  ]);
};

const action = useMutation<unknown, Error, string>({
  mutationFn: (kind: string) => {
    switch (kind) {
      case 'enable':
        return enableSchedule(scheduleKey.value);
      case 'pause':
        return pauseSchedule(scheduleKey.value);
      case 'resume':
        return resumeSchedule(scheduleKey.value);
      case 'disable':
        return disableSchedule(scheduleKey.value);
      case 'run':
        return runScheduleNow(scheduleKey.value);
      default:
        throw new Error(`未知操作: ${kind}`);
    }
  },
  onSuccess: async (_, kind) => {
    notifySuccess(kind === 'run' ? '已提交立即执行' : '任务状态已更新');
    await invalidate();
  },
  onError: (e) => notifyFailure(e),
});

const cancelRun = useMutation({
  mutationFn: (scheduleRunId: string) => cancelScheduleRun(scheduleRunId),
  onSuccess: async () => {
    notifySuccess('已提交取消请求');
    await invalidate();
  },
  onError: (e) => notifyFailure(e, '取消执行失败'),
});

const deleting = useMutation({
  mutationFn: () => deleteSchedule(scheduleKey.value),
  onSuccess: async () => {
    notifySuccess('定时任务已删除');
    await queryClient.invalidateQueries({ queryKey: queryKeys.schedulesAll });
    await router.push('/schedules');
  },
  onError: (e) => notifyFailure(e, '删除定时任务失败'),
});

const runChips = [
  { key: '', label: '全部' },
  { key: 'SUCCEEDED', label: '成功' },
  { key: 'FAILED', label: '失败' },
  { key: 'RUNNING', label: '运行中' },
  { key: 'SKIPPED', label: '跳过' },
];

const stateOf = (status: ScheduleRunStatus) => ({
  text: runStatusText[status],
  variant: runStatusTone[status],
});

async function confirmDelete() {
  if (!schedule.value) return;
  try {
    await ElMessageBox.confirm(
      `确定删除「${schedule.value.displayName}」吗？运行历史会保留。`,
      '删除定时任务',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  deleting.mutate();
}

async function saved() {
  await invalidate();
}
</script>

<template>
  <PageHeader>
    <template #actions>
      <el-button @click="router.push('/schedules')">返回列表</el-button>
      <el-button
        :disabled="!schedule"
        :loading="action.isPending.value"
        @click="action.mutate('run')"
      >
        立即执行
      </el-button>
      <el-button
        v-if="schedule?.state === 'ENABLED'"
        :loading="action.isPending.value"
        @click="action.mutate('pause')"
      >
        暂停
      </el-button>
      <el-button
        v-else-if="schedule?.state === 'PAUSED'"
        type="primary"
        :loading="action.isPending.value"
        @click="action.mutate('resume')"
      >
        恢复
      </el-button>
      <el-button
        v-else
        type="primary"
        :disabled="!schedule"
        :loading="action.isPending.value"
        @click="action.mutate('enable')"
      >
        启用
      </el-button>
      <el-button :disabled="!schedule" @click="editorOpen = true">编辑</el-button>
      <el-button type="danger" plain :disabled="!schedule" @click="confirmDelete">删除</el-button>
    </template>
  </PageHeader>

  <el-alert
    v-if="scheduleQuery.error.value"
    type="error"
    :closable="false"
    show-icon
    title="定时任务加载失败"
    :description="(scheduleQuery.error.value as Error).message"
  />

  <template v-else-if="schedule">
    <section class="summary-grid">
      <article class="summary-card">
        <span class="summary-label">状态</span>
        <AppBadge :variant="stateTone[schedule.state]">{{ stateText[schedule.state] }}</AppBadge>
        <p v-if="schedule.syncError" class="err-text">{{ schedule.syncError }}</p>
      </article>
      <article class="summary-card">
        <span class="summary-label">下次执行</span>
        <strong>{{ schedule.nextFireAtMs ? formatDateTime(schedule.nextFireAtMs) : '—' }}</strong>
        <small>{{ schedule.nextFireAtMs ? formatRelative(schedule.nextFireAtMs) : '等待启用' }}</small>
      </article>
      <article class="summary-card">
        <span class="summary-label">最近执行</span>
        <strong>{{ schedule.lastRunAtMs ? formatDateTime(schedule.lastRunAtMs) : '尚未执行' }}</strong>
        <AppBadge
          v-if="schedule.lastRunStatus"
          :variant="runStatusTone[schedule.lastRunStatus]"
        >
          {{ runStatusText[schedule.lastRunStatus] }}
        </AppBadge>
      </article>
      <article class="summary-card">
        <span class="summary-label">归属</span>
        <strong>{{ schedule.createdBy || '—' }}</strong>
        <small class="mono">{{ schedule.scheduleKey }}</small>
      </article>
    </section>

    <section class="detail-grid">
      <article class="detail-card">
        <h2>执行配置</h2>
        <MetadataTable :items="executionItems" label-width="108px" />
      </article>
      <article class="detail-card">
        <h2>任务输入</h2>
        <div v-if="schedule.promptKey" class="input-block">
          <span class="summary-label">Prompt</span>
          <span class="mono">{{ schedule.promptKey }}</span>
          <p>{{ prompts?.find((x) => x.promptKey === schedule?.promptKey)?.body || 'Prompt 正文未加载' }}</p>
        </div>
        <div v-else class="input-block">
          <span class="summary-label">内联任务指令</span>
          <p class="pre-wrap">{{ schedule?.taskText || '未配置' }}</p>
        </div>
      </article>
    </section>

    <section class="runs-head">
      <div>
        <h2>运行记录</h2>
        <p>每次计划触发或立即执行都会生成一条记录，并关联到执行链路。</p>
      </div>
      <el-radio-group v-model="runStatus" size="small">
        <el-radio-button v-for="chip in runChips" :key="chip.key" :value="chip.key">
          {{ chip.label }}
        </el-radio-button>
      </el-radio-group>
    </section>

    <TableCard :loading="runsQuery.isLoading.value">
      <EmptyState v-if="runs.length === 0" title="还没有运行记录" />
      <el-table v-else :data="runs" row-key="scheduleRunId">
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <AppBadge :variant="stateOf(row.status).variant">{{ stateOf(row.status).text }}</AppBadge>
          </template>
        </el-table-column>
        <el-table-column label="触发方式" width="100">
          <template #default="{ row }">{{ row.triggerType === 'MANUAL' ? '手动' : '计划' }}</template>
        </el-table-column>
        <el-table-column label="开始时间" min-width="170">
          <template #default="{ row }">{{ formatDateTime(row.startedAtMs) }}</template>
        </el-table-column>
        <el-table-column label="耗时" width="100">
          <template #default="{ row }">{{ formatDuration(row.durationMs ?? 0) }}</template>
        </el-table-column>
        <el-table-column label="会话" min-width="220" show-overflow-tooltip>
          <template #default="{ row }"><span class="mono">{{ row.sessionId || '—' }}</span></template>
        </el-table-column>
        <el-table-column label="结果" min-width="260" show-overflow-tooltip>
          <template #default="{ row }">
            <span v-if="row.errorMessage" class="err-text">{{ row.errorMessage }}</span>
            <span v-else>{{ row.outputPreview || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="150" align="right">
          <template #default="{ row }">
            <el-button
              v-if="row.traceRunId"
              size="small"
              @click="router.push(traceLink(row.traceRunId))"
            >
              链路
            </el-button>
            <el-button
              v-if="row.status === 'RUNNING'"
              size="small"
              type="danger"
              plain
              @click="cancelRun.mutate(row.scheduleRunId)"
            >
              取消
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </TableCard>
    <DataPager
      v-if="!runsQuery.isLoading.value && runTotal > 0"
      v-model:page="runPage"
      v-model:page-size="runPageSize"
      :total="runTotal"
    />
  </template>

  <ScheduleEditorDrawer
    v-if="schedule"
    v-model="editorOpen"
    :schedule="schedule"
    :agents="agents ?? []"
    :prompts="prompts ?? []"
    @saved="saved"
  />
</template>

<style scoped>
.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}
.summary-card,
.detail-card {
  border: 1px solid var(--bd);
  border-radius: 12px;
  background: var(--panel);
}
.summary-card {
  min-height: 108px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
.summary-label {
  color: var(--t3);
  font-size: 12px;
}
.summary-card strong {
  color: var(--t1);
  font-size: 15px;
}
.summary-card small {
  color: var(--t3);
}
.detail-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-bottom: 20px;
}
.detail-card {
  padding: 18px;
}
.detail-card h2,
.runs-head h2 {
  margin: 0 0 12px;
  font-size: 15px;
}
.input-block {
  display: grid;
  gap: 8px;
}
.input-block p {
  margin: 0;
  color: var(--t2);
  line-height: 1.7;
}
.pre-wrap {
  white-space: pre-wrap;
}
.runs-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin: 0 0 10px;
}
.runs-head p {
  margin: -6px 0 0;
  color: var(--t3);
  font-size: 12px;
}
.err-text {
  color: var(--red);
}
@media (max-width: 980px) {
  .summary-grid,
  .detail-grid {
    grid-template-columns: 1fr 1fr;
  }
}
@media (max-width: 680px) {
  .summary-grid,
  .detail-grid {
    grid-template-columns: 1fr;
  }
  .runs-head {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
