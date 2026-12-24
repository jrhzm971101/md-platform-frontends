<script setup lang="ts">
/**
 * 工作区「改动记录」Tab：按 Agent → userId → 会话 → run 查看 Harness 代码改动对照。
 */
import { computed, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  listWorkspaceCodeChangeRuns,
  listWorkspaceRuntimeSessions,
  listWorkspaceUsers,
} from '@/api/controlplane';
import { messageOf } from '@/features/controlplane/feedback';
import { queryKeys } from '@/lib/queryKeys';
import { formatRelative } from '@/lib/format';
import PaneCard from '@/components/ui/PaneCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppNote from '@/components/ui/AppNote.vue';
import CodeChangesViewer from '@/components/workspace/CodeChangesViewer.vue';

const props = defineProps<{ agentName: string }>();
const queryClient = useQueryClient();

const selectedUserId = ref('');
const selectedSessionId = ref('');
const selectedRunId = ref('');

const { data: users, isLoading: usersLoading, error: usersError } = useQuery({
  queryKey: computed(() => queryKeys.workspaceUsers(props.agentName)),
  queryFn: () => listWorkspaceUsers(props.agentName),
});

watch(users, (rows) => {
  const available = rows ?? [];
  if (selectedUserId.value && available.some((row) => row.userId === selectedUserId.value)) return;
  selectedUserId.value = available[0]?.userId ?? '';
}, { immediate: true });

const {
  data: sessions,
  isLoading: sessionsLoading,
  error: sessionsError,
} = useQuery({
  queryKey: computed(() => queryKeys.workspaceRuntimeSessions(props.agentName, selectedUserId.value)),
  queryFn: () => listWorkspaceRuntimeSessions(props.agentName, selectedUserId.value),
  enabled: () => Boolean(selectedUserId.value),
});

watch(sessions, (rows) => {
  const available = rows ?? [];
  if (selectedSessionId.value && available.some((row) => row.sessionId === selectedSessionId.value)) return;
  selectedSessionId.value = available[0]?.sessionId ?? '';
}, { immediate: true });

const scopeReady = computed(() => Boolean(selectedUserId.value && selectedSessionId.value));

const {
  data: runs,
  isLoading: runsLoading,
} = useQuery({
  queryKey: computed(() => [
    'workspace-code-change-runs',
    props.agentName,
    selectedUserId.value,
    selectedSessionId.value,
  ] as const),
  queryFn: () => listWorkspaceCodeChangeRuns(
    props.agentName,
    selectedUserId.value,
    selectedSessionId.value,
  ),
  enabled: scopeReady,
});

watch([selectedUserId, selectedSessionId], () => {
  selectedRunId.value = '';
});
watch(runs, (list) => {
  const available = list ?? [];
  if (selectedRunId.value && available.some((row) => row.runId === selectedRunId.value)) return;
  selectedRunId.value = available[0]?.runId ?? '';
}, { immediate: true });

function timeOf(value: number | null | undefined): string {
  return value ? formatRelative(new Date(value).toISOString()) : '—';
}

function refresh(): void {
  void queryClient.invalidateQueries({ queryKey: ['workspace-code-changes'] });
  void queryClient.invalidateQueries({ queryKey: ['workspace-code-file-diff'] });
  void queryClient.invalidateQueries({ queryKey: ['workspace-code-change-runs'] });
}
</script>

<template>
  <PaneCard title="改动记录" right="只读 · 修改前后对照">
    <AppNote>
      Harness Agent 首次修改代码前，平台会在沙箱内记录各仓库的 HEAD 作为基线；之后无论已提交、
      未提交还是新增文件，都可以按 baseSha 对照出本轮改动。沙箱空闲销毁前改动报告会随工作区
      快照保存到 TOS，销毁后仍可查看摘要。
    </AppNote>

    <div class="scope">
      <el-select
        v-model="selectedUserId"
        filterable
        :loading="usersLoading"
        placeholder="选择 userId"
        style="width: 240px"
      >
        <el-option
          v-for="row in users ?? []"
          :key="row.userId"
          :label="row.userId"
          :value="row.userId"
        />
      </el-select>

      <el-select
        v-model="selectedSessionId"
        filterable
        :loading="sessionsLoading"
        :disabled="!selectedUserId"
        placeholder="选择会话"
        style="width: 320px"
      >
        <el-option
          v-for="row in sessions ?? []"
          :key="row.sessionId"
          :label="row.sessionId"
          :value="row.sessionId"
        >
          <span class="opt">
            <span class="mono ellipsis">{{ row.sessionId }}</span>
            <span class="hint">{{ row.runs }} 次 · {{ timeOf(row.lastActiveMs) }}</span>
          </span>
        </el-option>
      </el-select>

      <el-select
        v-model="selectedRunId"
        :loading="runsLoading"
        :disabled="!scopeReady || (runs ?? []).length === 0"
        placeholder="选择 run"
        style="width: 340px"
      >
        <el-option
          v-for="row in runs ?? []"
          :key="row.runId"
          :label="row.runId"
          :value="row.runId"
        >
          <span class="opt">
            <span class="mono ellipsis">{{ row.runId }}</span>
            <span class="hint">{{ row.repoCount }} 个仓库 · {{ timeOf(row.capturedAtMs) }}</span>
          </span>
        </el-option>
      </el-select>

      <el-button :disabled="!scopeReady" @click="refresh">刷新</el-button>
    </div>

    <EmptyState v-if="usersError" title="读不到运行身份" :hint="messageOf(usersError)" />
    <EmptyState
      v-else-if="!usersLoading && (users ?? []).length === 0"
      title="这个 Agent 还没有运行过的身份"
      hint="先发起一次 Harness 对话并让它修改代码。"
    />
    <EmptyState
      v-else-if="sessionsError"
      title="读不到会话"
      :hint="messageOf(sessionsError)"
    />
    <EmptyState
      v-else-if="selectedUserId && !sessionsLoading && (sessions ?? []).length === 0"
      title="这个身份还没有可查看的会话"
      hint="完成一次 Harness 对话后再回来查看。"
    />
    <EmptyState
      v-else-if="scopeReady && !runsLoading && selectedRunId === ''"
      title="这个会话还没有记录到代码基线"
      hint="只有 Harness Agent 在 /workspace/code 下操作 git 仓库时才会记录代码基线。"
    />
  </PaneCard>

  <div v-if="scopeReady && selectedRunId" class="viewer-wrap">
    <CodeChangesViewer
      :agent-name="agentName"
      :user-id="selectedUserId"
      :session-id="selectedSessionId"
      :run-id="selectedRunId"
    />
  </div>
</template>

<style scoped>
.scope {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex-wrap: wrap;
  margin-top: var(--s3);
}
.viewer-wrap {
  margin-top: var(--s4);
}
.opt {
  display: flex;
  justify-content: space-between;
  gap: var(--s5);
  width: 100%;
}
.ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
