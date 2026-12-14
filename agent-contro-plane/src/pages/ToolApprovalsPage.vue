<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  platformGovernanceApi,
  type ToolApproval,
  type ToolApprovalTool,
} from '@/api/platformGovernance';
import { listAgents } from '@/api/controlplane';
import { notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import { queryKeys } from '@/lib/queryKeys';
import { agentDisplayName } from '@/lib/agentDisplay';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import AppNote from '@/components/ui/AppNote.vue';
import DataPager from '@/components/ui/DataPager.vue';
import MetadataTable from '@/components/ui/MetadataTable.vue';
import type { KVItem } from '@/components/ui/types';
import { usePageActive } from '@/lib/usePageActive';

const queryClient = useQueryClient();
const pageActive = usePageActive();
const { data, isLoading, isFetching, error, refetch } = useQuery({
  queryKey: queryKeys.toolApprovals,
  queryFn: platformGovernanceApi.listToolApprovals,
  enabled: pageActive,
  refetchInterval: () => (pageActive.value ? 5_000 : false),
});

const rows = computed(() => data.value ?? []);
const { data: agents } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });
const displayNameOf = computed(() => agentDisplayName(agents.value));
const keyword = ref('');
const page = ref(1);
const pageSize = ref(10);
const filteredRows = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return rows.value;
  return rows.value.filter((row) =>
    [
      row.confirmationId,
      row.agentId,
      displayNameOf.value(row.agentId),
      row.sessionId,
      row.userId,
      ...row.tools.map((tool) => tool.name),
    ]
      .join(' ')
      .toLowerCase()
      .includes(q),
  );
});
const visible = computed(() =>
  filteredRows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value),
);
watch(keyword, () => {
  page.value = 1;
});

const drawerOpen = ref(false);
const selected = ref<ToolApproval | null>(null);
const decisions = ref<Record<string, boolean>>({});
const submitting = ref(false);
const resultText = ref('');

const approvalItems = computed<KVItem[]>(() => {
  const current = selected.value;
  if (!current) return [];
  return [
    {
      label: 'Agent',
      value: displayNameOf.value(current.agentId),
      note: current.agentId,
    },
    { label: '申请人', value: current.userId, mono: true },
    { label: '确认人', value: approvalModeLabel(current.approvalMode) },
    { label: '会话', value: current.sessionId, mono: true },
    { label: '过期时间', value: expiresAt(current.expiresAtMs), mono: true },
  ];
});

function approvalModeLabel(value: ToolApproval['approvalMode']): string {
  if (value === 'ADMIN') return '管理员审批';
  return '本人确认';
}

function open(row: ToolApproval) {
  selected.value = row;
  decisions.value = Object.fromEntries(row.tools.map((tool) => [tool.toolCallId, true]));
  resultText.value = '';
  drawerOpen.value = true;
}

function decideAll(approved: boolean) {
  if (!selected.value) return;
  decisions.value = Object.fromEntries(
    selected.value.tools.map((tool) => [tool.toolCallId, approved]),
  );
}

async function submit() {
  if (!selected.value || submitting.value) return;
  submitting.value = true;
  resultText.value = '';
  try {
    const result = await platformGovernanceApi.decideToolApproval(
      selected.value.confirmationId,
      selected.value.tools.map((tool) => ({
        toolCallId: tool.toolCallId,
        approved: decisions.value[tool.toolCallId] !== false,
      })),
    );
    resultText.value = result.output || '审批已提交，Agent 已从原会话继续执行。';
    notifySuccess('审批已处理', result.status ? `执行状态：${result.status}` : undefined);
    await queryClient.invalidateQueries({ queryKey: queryKeys.toolApprovals });
  } catch (error) {
    notifyFailure(error, '处理工具审批失败');
  } finally {
    submitting.value = false;
  }
}

function inputText(tool: ToolApprovalTool): string {
  try {
    return JSON.stringify(tool.input, null, 2);
  } catch {
    return String(tool.input);
  }
}

function expiresAt(value: number): string {
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}
</script>

<template>
  <PageHeader
    title="工具审批"
    subtitle="处理需要确认的工具调用。"
  >
    <template #actions>
      <el-button :loading="isFetching" @click="refetch()">刷新</el-button>
    </template>
  </PageHeader>

  <AppNote>
    仅展示需要管理员处理的 ASK 工单；申请人自行确认的工单不会进入此列表。请求 10 分钟后过期。
  </AppNote>

  <FilterBar :result="{ count: visible.length, total: filteredRows.length, noun: '条待审批' }">
    <FilterField label="关键字" width="360px">
      <el-input v-model="keyword" clearable placeholder="Agent / 用户 / 会话 / 工具" />
    </FilterField>
  </FilterBar>

  <TableCard :loading="isLoading">
    <EmptyState
      v-if="error"
      title="读不到待审批工具调用"
      :hint="(error as Error).message"
    />
    <EmptyState
      v-else-if="visible.length === 0"
      :title="rows.length === 0 ? '当前没有待审批的工具调用' : '没有符合条件的审批'"
      hint="权限规则命中 ASK 且 Agent 发起工具调用后，请求会出现在这里。"
    />
    <el-table v-else :data="visible" @row-click="open">
      <el-table-column label="审批请求" min-width="240">
        <template #default="{ row }">
          <span class="mono strong">{{ row.confirmationId }}</span>
        </template>
      </el-table-column>
      <el-table-column label="Agent" width="170">
        <template #default="{ row }">
          <span>{{ displayNameOf(row.agentId) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="申请人" width="120">
        <template #default="{ row }">
          <span class="mono">{{ row.userId }}</span>
        </template>
      </el-table-column>
      <el-table-column label="确认人" width="130">
        <template #default="{ row }">
          <span>{{ approvalModeLabel(row.approvalMode) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="工具" width="140">
        <template #default="{ row }">
          <button
            type="button"
            class="meta-summary"
            :aria-label="`查看审批请求 ${row.confirmationId} 的工具明细`"
            @click.stop="open(row)"
          >
            <span>{{ row.tools.length }} 个工具</span>
          </button>
        </template>
      </el-table-column>
      <el-table-column label="过期时间" width="172">
        <template #default="{ row }">
          <span class="mono muted">{{ expiresAt(row.expiresAtMs) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="80" align="right">
        <template #default="{ row }">
          <el-button link type="primary" @click.stop="open(row)">处理</el-button>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>
  <DataPager
    v-if="!isLoading && !error && filteredRows.length > 0"
    v-model:page="page"
    v-model:page-size="pageSize"
    :total="filteredRows.length"
  />

  <el-drawer v-model="drawerOpen" size="760px" :with-header="false" destroy-on-close>
    <template v-if="selected">
      <header class="approval-head">
        <div>
          <h2>工具调用审批</h2>
          <p class="mono">{{ selected.confirmationId }}</p>
        </div>
        <AppBadge variant="rw">{{ selected.tools.length }} 个工具</AppBadge>
      </header>

      <div class="approval-meta">
        <MetadataTable :items="approvalItems" label-width="110px" />
      </div>

      <div class="decision-bar">
        <span>批量设置</span>
        <el-button size="small" @click="decideAll(true)">全部允许</el-button>
        <el-button size="small" @click="decideAll(false)">全部拒绝</el-button>
      </div>

      <section
        v-for="tool in selected.tools"
        :key="tool.toolCallId"
        class="tool-card"
      >
        <header>
          <div>
            <b class="mono">{{ tool.name }}</b>
            <span class="mono">{{ tool.toolCallId }}</span>
          </div>
          <el-radio-group v-model="decisions[tool.toolCallId]" size="small">
            <el-radio-button :value="true">允许</el-radio-button>
            <el-radio-button :value="false">拒绝</el-radio-button>
          </el-radio-group>
        </header>
        <pre>{{ inputText(tool) }}</pre>
      </section>

      <el-alert
        v-if="resultText"
        :title="resultText"
        type="success"
        :closable="false"
        show-icon
      />

      <footer class="approval-actions">
        <el-button @click="drawerOpen = false">关闭</el-button>
        <el-button type="primary" :loading="submitting" @click="submit">
          提交审批并恢复执行
        </el-button>
      </footer>
    </template>
  </el-drawer>
</template>

<style scoped>
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.approval-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s4);
  padding-bottom: var(--s4);
  border-bottom: 1px solid var(--bd);
}
.approval-head h2 {
  margin: 0;
  font-size: 20px;
}
.approval-head p {
  margin: 5px 0 0;
  color: var(--t3);
  font-size: 12px;
}
.approval-meta {
  overflow: hidden;
  margin: var(--s5) 0;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.decision-bar {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: var(--s3);
  color: var(--t3);
  font-size: 12.5px;
}
.tool-card {
  margin-bottom: var(--s3);
  overflow: hidden;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.tool-card header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s3);
  padding: 12px var(--s4);
  border-bottom: 1px solid var(--bd-soft);
  background: var(--panel-soft);
}
.tool-card header div:first-child {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.tool-card header b {
  font-size: 13px;
}
.tool-card header span {
  color: var(--t3);
  font-size: 11.5px;
}
.tool-card pre {
  max-height: 260px;
  margin: 0;
  padding: var(--s4);
  overflow: auto;
  background: var(--panel);
  color: var(--t2);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.approval-actions {
  position: sticky;
  bottom: -20px;
  display: flex;
  justify-content: flex-end;
  gap: var(--s2);
  margin: var(--s5) -20px -20px;
  padding: var(--s4) var(--s5);
  border-top: 1px solid var(--bd);
  background: var(--panel);
}
</style>
