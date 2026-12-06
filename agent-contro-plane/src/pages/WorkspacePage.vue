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
import { listWorkspaceConfigAgents } from '@/api/controlplane';
import type { WorkspaceConfigAgentRow } from '@/api/controlplane/types';
import { messageOf } from '@/features/controlplane/feedback';
import { queryKeys } from '@/lib/queryKeys';
import { harnessLink } from '@/lib/links';
import { formatRelative } from '@/lib/format';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';

const router = useRouter();

const { data: agents, isLoading, error } = useQuery({
  queryKey: queryKeys.workspaceConfigAgents,
  queryFn: listWorkspaceConfigAgents,
});

const agentRows = computed<WorkspaceConfigAgentRow[]>(() => agents.value ?? []);

function openAgent(row: WorkspaceConfigAgentRow): void {
  void router.push(`/workspace/${encodeURIComponent(row.agentName)}`);
}
</script>

<template>
  <TableCard :loading="isLoading">
    <EmptyState
      v-if="error"
      title="读不到 TOS 工作区配置清单"
      :hint="messageOf(error)"
    />
    <EmptyState
      v-else-if="agentRows.length === 0"
      title="还没有可维护的 HARNESS 工作区"
      hint="先在 Harness 页面创建 Agent，或在详情页迁移本地模板 / 旧 MySQL KV。"
    />
    <el-table v-else :data="agentRows">
      <el-table-column label="Agent" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">
          <router-link class="strong lk" :to="harnessLink(row.agentName)">
            {{ row.agentName }}
          </router-link>
        </template>
      </el-table-column>
      <el-table-column label="存储" width="130">
        <template #default>
          <AppBadge variant="managed">TOS</AppBadge>
        </template>
      </el-table-column>
      <el-table-column prop="revision" label="Revision" width="110" align="right">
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
