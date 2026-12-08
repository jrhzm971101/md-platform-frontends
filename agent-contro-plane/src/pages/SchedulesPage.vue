<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessageBox } from 'element-plus';
import { listAgents, listPrompts } from '@/api/controlplane';
import {
  deleteSchedule,
  disableSchedule,
  enableSchedule,
  listSchedules,
  pauseSchedule,
  resumeSchedule,
  runScheduleNow,
  type AgentSchedule,
} from '@/api/schedules';
import ScheduleEditorDrawer from '@/components/schedules/ScheduleEditorDrawer.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import FilterField from '@/components/ui/FilterField.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import TableCard from '@/components/ui/TableCard.vue';
import DataPager from '@/components/ui/DataPager.vue';
import { notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import {
  runStatusText,
  runStatusTone,
  scheduleTriggerText,
  stateText,
  stateTone,
} from '@/features/schedules/presentation';
import { formatRelative } from '@/lib/format';
import { queryKeys } from '@/lib/queryKeys';
import { useDebounce } from '@/lib/useDebounce';
import { usePageActive } from '@/lib/usePageActive';

const router = useRouter();
const queryClient = useQueryClient();
const pageActive = usePageActive();
const page = ref(1);
const pageSize = ref(10);
const keywordInput = ref('');
const keyword = useDebounce(keywordInput, 250);
const state = ref('');
const agentName = ref('');
const editorOpen = ref(false);
const editing = ref<AgentSchedule | null>(null);

const filter = computed(() => ({
  keyword: keyword.value ?? '',
  state: state.value,
  agentName: agentName.value,
  page: page.value,
  size: pageSize.value,
}));
watch([keyword, state, agentName], () => {
  page.value = 1;
});

const {
  data,
  isLoading,
  error,
  refetch,
} = useQuery({
  queryKey: computed(() => queryKeys.schedules(filter.value)),
  queryFn: () => listSchedules(filter.value),
  enabled: pageActive,
  refetchInterval: () => (pageActive.value ? 15_000 : false),
});

const { data: agents } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });
const { data: prompts } = useQuery({ queryKey: queryKeys.prompts, queryFn: listPrompts });
const rows = computed(() => data.value?.items ?? []);
const total = computed(() => data.value?.total ?? 0);

const stateLabel = (value: AgentSchedule['state']) => stateText[value];
const stateBadge = (value: AgentSchedule['state']) => stateTone[value];
const runLabel = (value: AgentSchedule['lastRunStatus']) => value ? runStatusText[value] : '—';
const runBadge = (value: AgentSchedule['lastRunStatus']) => value ? runStatusTone[value] : 'off';

const chips = [
  { key: '', label: '全部' },
  { key: 'ENABLED', label: '运行中' },
  { key: 'PAUSED', label: '已暂停' },
  { key: 'SYNC_ERROR', label: '异常' },
];

const invalidate = async () => {
  await queryClient.invalidateQueries({ queryKey: queryKeys.schedulesAll });
};

const action = useMutation({
  mutationFn: async ({ kind, row }: { kind: string; row: AgentSchedule }) => {
    switch (kind) {
      case 'enable':
        return enableSchedule(row.scheduleKey);
      case 'pause':
        return pauseSchedule(row.scheduleKey);
      case 'resume':
        return resumeSchedule(row.scheduleKey);
      case 'disable':
        return disableSchedule(row.scheduleKey);
      case 'run':
        return runScheduleNow(row.scheduleKey);
      default:
        throw new Error(`未知操作: ${kind}`);
    }
  },
  onSuccess: async (_, variables) => {
    notifySuccess(`已${variables.kind === 'run' ? '提交执行' : '更新任务状态'}`);
    await invalidate();
  },
  onError: (e) => notifyFailure(e),
});

const deleting = useMutation({
  mutationFn: (row: AgentSchedule) => deleteSchedule(row.scheduleKey),
  onSuccess: async () => {
    notifySuccess('定时任务已删除');
    await invalidate();
  },
  onError: (e) => notifyFailure(e, '删除定时任务失败'),
});

function openCreate() {
  editing.value = null;
  editorOpen.value = true;
}

function openDetail(row: AgentSchedule) {
  void router.push(`/schedules/${encodeURIComponent(row.scheduleKey)}`);
}

async function confirmDelete(row: AgentSchedule) {
  try {
    await ElMessageBox.confirm(
      `确定删除「${row.displayName}」吗？运行历史会保留，但后续不再触发。`,
      '删除定时任务',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  deleting.mutate(row);
}

async function saved() {
  await invalidate();
  await refetch();
}
</script>

<template>
  <PageHeader>
    <template #actions>
      <el-button type="primary" @click="openCreate">新建定时任务</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: rows.length, total, noun: '个任务' }">
    <template #chips>
      <FilterChips v-model="state" :items="chips" label="任务状态" />
    </template>
    <FilterField label="关键字" width="260px">
      <el-input v-model="keywordInput" clearable placeholder="名称 / Agent / 说明" />
    </FilterField>
    <FilterField label="Agent" width="220px">
      <el-select v-model="agentName" clearable filterable placeholder="全部 Agent">
        <el-option
          v-for="agent in agents ?? []"
          :key="agent.agentName"
          :label="agent.displayName"
          :value="agent.agentName"
        />
      </el-select>
    </FilterField>
    <template #actions>
      <el-button :disabled="!keywordInput && !state && !agentName" @click="keywordInput = ''; state = ''; agentName = ''">
        重置
      </el-button>
    </template>
  </FilterBar>

  <el-alert
    v-if="error"
    type="error"
    :closable="false"
    show-icon
    title="定时任务加载失败"
    :description="(error as Error).message"
  />

  <TableCard v-else :loading="isLoading">
    <EmptyState
      v-if="rows.length === 0"
      title="还没有定时任务"
      hint="可以在这里创建，也可以直接对绑定了定时任务工具的 Agent 说“每天 9 点执行……”。"
    >
      <template #action>
        <el-button type="primary" @click="openCreate">创建第一个任务</el-button>
      </template>
    </EmptyState>
    <el-table v-else :data="rows" row-key="scheduleKey" highlight-current-row @row-click="openDetail">
      <el-table-column label="任务" min-width="220">
        <template #default="{ row }">
          <div class="cell-main">{{ row.displayName }}</div>
          <div class="cell-sub mono">{{ row.scheduleKey }}</div>
        </template>
      </el-table-column>
      <el-table-column label="Agent" min-width="170">
        <template #default="{ row }">
          <span>{{ agents?.find((x) => x.agentName === row.agentName)?.displayName ?? row.agentName }}</span>
          <div class="cell-sub mono">{{ row.agentName }}</div>
        </template>
      </el-table-column>
      <el-table-column label="触发规则" min-width="230">
        <template #default="{ row }">
          <span class="mono">{{ scheduleTriggerText(row) }}</span>
          <div class="cell-sub">{{ row.zoneId }}</div>
        </template>
      </el-table-column>
      <el-table-column label="状态" min-width="120">
        <template #default="{ row }">
          <AppBadge :variant="stateBadge(row.state)">{{ stateLabel(row.state) }}</AppBadge>
          <div v-if="row.syncError" class="cell-sub err-text" :title="row.syncError">同步失败</div>
        </template>
      </el-table-column>
      <el-table-column label="下次执行" min-width="150">
        <template #default="{ row }">
          {{ row.nextFireAtMs ? formatRelative(row.nextFireAtMs) : '—' }}
        </template>
      </el-table-column>
      <el-table-column label="上次执行" min-width="160">
        <template #default="{ row }">
          <template v-if="row.lastRunAtMs">
            <AppBadge v-if="row.lastRunStatus" :variant="runBadge(row.lastRunStatus)">
              {{ runLabel(row.lastRunStatus) }}
            </AppBadge>
            <div class="cell-sub">{{ formatRelative(row.lastRunAtMs) }}</div>
          </template>
          <span v-else class="muted">尚未执行</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="270" align="right">
        <template #default="{ row }">
          <el-button
            size="small"
            type="primary"
            plain
            :loading="action.isPending.value"
            @click.stop="action.mutate({ kind: 'run', row })"
          >
            立即执行
          </el-button>
          <el-button
            v-if="row.state === 'ENABLED'"
            size="small"
            @click.stop="action.mutate({ kind: 'pause', row })"
          >
            暂停
          </el-button>
          <el-button
            v-else-if="row.state === 'PAUSED'"
            size="small"
            @click.stop="action.mutate({ kind: 'resume', row })"
          >
            恢复
          </el-button>
          <el-button
            v-else
            size="small"
            @click.stop="action.mutate({ kind: 'enable', row })"
          >
            启用
          </el-button>
          <el-button size="small" type="danger" plain @click.stop="confirmDelete(row)">删除</el-button>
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

  <ScheduleEditorDrawer
    v-model="editorOpen"
    :schedule="editing"
    :agents="agents ?? []"
    :prompts="prompts ?? []"
    @saved="saved"
  />
</template>

<style scoped>
.err-text {
  color: var(--red);
}
</style>
