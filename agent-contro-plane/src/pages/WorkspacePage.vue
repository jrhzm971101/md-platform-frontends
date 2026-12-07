<script setup lang="ts">
/**
 * 工作区 · TOS 可维护配置列表。
 *
 * 页面只读配置仓库清单，不直接访问磁盘或某个运行中的 Sandbox。正文在 TOS，
 * MySQL 保存当前 revision、文件版本和审计信息。
 */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import { listAgents, listWorkspaceConfigAgents } from '@/api/controlplane';
import type { WorkspaceConfigAgentRow } from '@/api/controlplane/types';
import { messageOf } from '@/features/controlplane/feedback';
import { queryKeys } from '@/lib/queryKeys';
import { harnessLink } from '@/lib/links';
import { formatRelative } from '@/lib/format';
import { agentDisplayName } from '@/lib/agentDisplay';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';

const router = useRouter();

const { data: agents, isLoading, error } = useQuery({
  queryKey: queryKeys.workspaceConfigAgents,
  queryFn: listWorkspaceConfigAgents,
});
const { data: agentCatalog } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });

const agentRows = computed<WorkspaceConfigAgentRow[]>(() => agents.value ?? []);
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
      title="还没有可维护的工作区"
      hint="先创建 Harness Agent，再维护工作区配置。"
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
        <template #default="{ row }"><span class="mono">r{{ row.revision }}</span></template>
      </el-table-column>
      <el-table-column prop="files" label="文件" width="90" align="right" />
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
          <el-button link type="primary" @click="openAgent(row)">维护配置</el-button>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>
</template>
