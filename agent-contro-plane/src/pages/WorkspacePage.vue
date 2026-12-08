<script setup lang="ts">
/**
 * 工作区列表。
 *
 * 进入详情后可切换“可维护配置”和“运行态文件”：前者维护 TOS 配置仓库，
 * 后者只读查看 MEMORY.md / memory/。
 */
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import { listAgents, listWorkspaceConfigAgentsPage } from '@/api/controlplane';
import type { WorkspaceConfigAgentRow } from '@/api/controlplane/types';
import { messageOf } from '@/features/controlplane/feedback';
import { queryKeys } from '@/lib/queryKeys';
import { harnessLink } from '@/lib/links';
import { formatRelative } from '@/lib/format';
import { agentDisplayName } from '@/lib/agentDisplay';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import DataPager from '@/components/ui/DataPager.vue';

const router = useRouter();
const page = ref(1);
const pageSize = ref(10);

const { data: agentPage, isLoading, error } = useQuery({
  queryKey: ['workspace-config-agents', 'page', page, pageSize],
  queryFn: () => listWorkspaceConfigAgentsPage({ page: page.value, size: pageSize.value }),
  placeholderData: (previous) => previous,
});
const { data: agentCatalog } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });

const agentRows = computed<WorkspaceConfigAgentRow[]>(() => agentPage.value?.items ?? []);
const total = computed(() => agentPage.value?.total ?? 0);
const displayNameOf = computed(() => agentDisplayName(agentCatalog.value));

function openAgent(row: WorkspaceConfigAgentRow): void {
  void router.push(`/workspace/${encodeURIComponent(row.agentName)}`);
}
</script>

<template>
  <TableCard :loading="isLoading">
    <EmptyState
      v-if="error"
      title="读不到工作区配置"
      :hint="messageOf(error)"
    />
    <EmptyState
      v-else-if="agentRows.length === 0"
      title="还没有工作区"
      hint="先创建 Harness Agent，再维护配置或查看运行态文件。"
    />
    <el-table v-else :data="agentRows">
      <el-table-column label="Agent" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">
          <router-link class="strong lk" :to="harnessLink(row.agentName)">
            {{ displayNameOf(row.agentName) }}
          </router-link>
        </template>
      </el-table-column>
      <el-table-column prop="revision" label="版本" width="110" align="right">
        <template #default="{ row }">
          <span v-if="row.storageMode === 'TOS'" class="mono">r{{ row.revision }}</span>
          <span v-else>—</span>
        </template>
      </el-table-column>
      <el-table-column label="存储" width="150">
        <template #default="{ row }">
          {{ row.storageMode === 'LOCAL' ? '本机文件系统' : 'Sandbox + TOS' }}
        </template>
      </el-table-column>
      <el-table-column prop="files" label="配置文件" width="100" align="right">
        <template #default="{ row }">
          {{ row.storageMode === 'TOS' ? row.files : '—' }}
        </template>
      </el-table-column>
      <el-table-column prop="deleted" label="已删除" width="100" align="right">
        <template #default="{ row }">{{ row.deleted || '—' }}</template>
      </el-table-column>
      <el-table-column label="最近修改" width="160">
        <template #default="{ row }">
          <span :title="row.updatedAtMs ? new Date(row.updatedAtMs).toISOString() : ''">
            {{ row.updatedAtMs ? formatRelative(new Date(row.updatedAtMs).toISOString()) : '—' }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="110" align="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openAgent(row)">进入工作区</el-button>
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
</template>
