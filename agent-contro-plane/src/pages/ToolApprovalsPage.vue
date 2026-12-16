<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  platformGovernanceApi,
  type ToolApproval,
  type ToolApprovalTool,
} from '@/api/platformGovernance';
import { listAgents } from '@/api/controlplane';
import { notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import { publishToolApprovalResolved } from '@/features/chat/approvalSync';
import { queryKeys } from '@/lib/queryKeys';
import { agentDisplayName } from '@/lib/agentDisplay';
import { chatSessionLink } from '@/lib/links';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import AppNote from '@/components/ui/AppNote.vue';
import DataPager from '@/components/ui/DataPager.vue';
import MetadataTable from '@/components/ui/MetadataTable.vue';
import type { BadgeVariant, KVItem } from '@/components/ui/types';
import { usePageActive } from '@/lib/usePageActive';

type ApprovalFilter = 'ALL' | 'PENDING' | 'DONE';

const queryClient = useQueryClient();
const router = useRouter();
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
const statusFilter = ref<ApprovalFilter>('ALL');
const page = ref(1);
const pageSize = ref(10);
const pendingCount = computed(() => rows.value.filter((row) => row.status === 'PENDING').length);
const doneCount = computed(() => rows.value.length - pendingCount.value);

const filteredRows = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return rows.value.filter((row) => {
    if (statusFilter.value === 'PENDING' && row.status !== 'PENDING') return false;
    if (statusFilter.value === 'DONE' && row.status === 'PENDING') return false;
    if (!q) return true;
    return [
      row.confirmationId,
      row.agentId,
      displayNameOf.value(row.agentId),
      row.sessionId,
      row.userId,
      row.decisionBy ?? '',
      row.decisionNote ?? '',
      ...row.tools.map((tool) => tool.name),
    ]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
});
const visible = computed(() =>
  filteredRows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value),
);
watch([keyword, statusFilter], () => {
  page.value = 1;
});

const drawerOpen = ref(false);
const selected = ref<ToolApproval | null>(null);
const decisions = ref<Record<string, boolean>>({});
const decisionNote = ref('');
const submitting = ref(false);
const selectedIsPending = computed(() => selected.value?.status === 'PENDING');

const approvalItems = computed<KVItem[]>(() => {
  const current = selected.value;
  if (!current) return [];
  const items: KVItem[] = [
    {
      label: 'Agent',
      value: displayNameOf.value(current.agentId),
      note: current.agentId,
    },
    { label: '申请人', value: current.userId, mono: true },
    { label: '确认人', value: approvalModeLabel(current.approvalMode) },
    { label: '状态', value: statusLabel(current) },
    { label: '会话', value: current.sessionId, mono: true },
    { label: '过期时间', value: formatTime(current.expiresAtMs), mono: true },
  ];
  if (current.decisionBy) {
    items.push({
      label: '处理人',
      value: current.decisionBy,
      note: current.decisionAtMs ? formatTime(current.decisionAtMs) : undefined,
      mono: true,
    });
  }
  if (current.status === 'CONSUMED') {
    items.push({
      label: '后台恢复',
      value: resumeLabel(current),
      note: current.resumeError || undefined,
    });
  }
  if (current.decisionNote) {
    items.push({ label: '审批备注', value: current.decisionNote });
  }
  return items;
});

function approvalModeLabel(value: ToolApproval['approvalMode']): string {
  return value === 'ADMIN' ? '管理员审批' : '本人确认';
}

function statusLabel(row: ToolApproval): string {
  if (row.status === 'PENDING') return '待审批';
  if (row.status === 'EXPIRED') return '已过期';
  if (row.decision === 'APPROVED') return '已通过';
  if (row.decision === 'REJECTED') return '已拒绝';
  if (row.decision === 'PARTIAL') return '部分通过';
  return '已处理';
}

function statusVariant(row: ToolApproval): BadgeVariant {
  if (row.status === 'PENDING') return 'wait';
  if (row.status === 'EXPIRED') return 'off';
  if (row.decision === 'APPROVED') return 'ok';
  if (row.decision === 'REJECTED') return 'err';
  return 'hosted';
}

function resumeLabel(row: ToolApproval): string {
  switch (row.resumeStatus) {
    case 'SCHEDULED': return '后台排队中';
    case 'RUNNING': return '后台执行中';
    case 'COMPLETED': return '执行完成';
    case 'WAITING_APPROVAL': return '等待下一次审批';
    case 'FAILED': return '恢复失败';
    case 'CANCELLED': return '执行已取消';
    default: return '尚未开始';
  }
}

function open(row: ToolApproval) {
  selected.value = row;
  decisions.value = Object.fromEntries(
    row.tools.map((tool) => {
      const saved = row.decisions.find((item) => item.toolCallId === tool.toolCallId);
      return [tool.toolCallId, saved?.approved ?? true];
    }),
  );
  decisionNote.value = row.decisionNote ?? '';
  drawerOpen.value = true;
}

function decideAll(approved: boolean) {
  if (!selected.value) return;
  decisions.value = Object.fromEntries(
    selected.value.tools.map((tool) => [tool.toolCallId, approved]),
  );
}

async function submit() {
  const current = selected.value;
  if (!current || !selectedIsPending.value || submitting.value) return;
  submitting.value = true;
  try {
    // 接口只提交决定并立即返回；Agent 的后续执行由服务端后台任务完成。
    const result = await platformGovernanceApi.decideToolApproval(
      current.confirmationId,
      current.tools.map((tool) => ({
        toolCallId: tool.toolCallId,
        approved: decisions.value[tool.toolCallId] !== false,
      })),
      decisionNote.value.trim(),
    );
    // 通知已经打开的原对话页：确认弹窗立即收起并转入恢复执行态，不要求用户手动刷新。
    publishToolApprovalResolved({
      confirmationId: current.confirmationId,
      agentId: current.agentId,
      userId: current.userId,
      sessionId: current.sessionId,
      runId: '',
      status: result.resumeStatus || 'SCHEDULED',
      output: '',
    });
    notifySuccess('审批已提交', result.message);
    drawerOpen.value = false;
    await queryClient.invalidateQueries({ queryKey: queryKeys.toolApprovals });
  } catch (error) {
    notifyFailure(error, '处理工具审批失败');
  } finally {
    submitting.value = false;
  }
}

function openOriginalConversation(): void {
  const current = selected.value;
  if (!current) return;
  drawerOpen.value = false;
  void router.push(chatSessionLink(current.agentId, current.userId, current.sessionId));
}

function savedDecision(tool: ToolApprovalTool): string {
  const saved = selected.value?.decisions.find((item) => item.toolCallId === tool.toolCallId);
  if (!saved) return '未记录';
  return saved.approved ? '允许' : '拒绝';
}

function inputText(tool: ToolApprovalTool): string {
  try {
    return JSON.stringify(tool.input, null, 2);
  } catch {
    return String(tool.input);
  }
}

function formatTime(value: number): string {
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}
</script>

<template>
  <PageHeader
    title="工具审批"
    subtitle="处理需要管理员确认的工具调用，并保留完整审批记录。"
  >
    <template #actions>
      <el-button :loading="isFetching" @click="refetch()">刷新</el-button>
    </template>
  </PageHeader>

  <AppNote>
    审批通过或拒绝后，请求会立即结束；Agent 在后台继续执行，恢复结果与失败原因会持续写回当前工单。
    历史工单不会消失，可按状态筛选或检索。
  </AppNote>

  <FilterBar :result="{ count: visible.length, total: filteredRows.length, noun: '条工单' }">
    <FilterField label="状态" width="230px">
      <el-radio-group v-model="statusFilter" size="small">
        <el-radio-button value="ALL">全部 {{ rows.length }}</el-radio-button>
        <el-radio-button value="PENDING">待审批 {{ pendingCount }}</el-radio-button>
        <el-radio-button value="DONE">已处理 {{ doneCount }}</el-radio-button>
      </el-radio-group>
    </FilterField>
    <FilterField label="关键字" width="330px">
      <el-input v-model="keyword" clearable placeholder="Agent / 用户 / 工具 / 审批人" />
    </FilterField>
  </FilterBar>

  <TableCard :loading="isLoading">
    <EmptyState
      v-if="error"
      title="读不到工具审批记录"
      :hint="(error as Error).message"
    />
    <EmptyState
      v-else-if="visible.length === 0"
      :title="rows.length === 0 ? '当前没有管理员审批工单' : '没有符合条件的审批记录'"
      hint="权限规则命中 ASK 且审批人范围是管理员时，请求会出现在这里；处理后会保留为历史记录。"
    />
    <el-table v-else :data="visible" @row-click="open">
      <el-table-column label="审批请求" min-width="220">
        <template #default="{ row }">
          <span class="mono strong">{{ row.confirmationId }}</span>
        </template>
      </el-table-column>
      <el-table-column label="Agent" width="160">
        <template #default="{ row }">
          <span>{{ displayNameOf(row.agentId) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="申请人" width="115">
        <template #default="{ row }">
          <span class="mono">{{ row.userId }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="145">
        <template #default="{ row }">
          <AppBadge :variant="statusVariant(row)">{{ statusLabel(row) }}</AppBadge>
          <span v-if="row.status === 'CONSUMED'" class="resume-sub">{{ resumeLabel(row) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="工具" width="120">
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
      <el-table-column label="审批人" width="120">
        <template #default="{ row }">
          <span class="mono">{{ row.decisionBy || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="创建时间" width="172">
        <template #default="{ row }">
          <span class="mono muted">{{ formatTime(row.createdAtMs) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="78" align="right">
        <template #default="{ row }">
          <el-button link type="primary" @click.stop="open(row)">
            {{ row.status === 'PENDING' ? '处理' : '查看' }}
          </el-button>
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
          <h2>{{ selectedIsPending ? '工具调用审批' : '审批记录详情' }}</h2>
          <p class="mono">{{ selected.confirmationId }}</p>
        </div>
        <AppBadge :variant="statusVariant(selected)">{{ statusLabel(selected) }}</AppBadge>
      </header>

      <div class="approval-meta">
        <MetadataTable :items="approvalItems" label-width="110px" />
      </div>

      <div v-if="selectedIsPending" class="decision-bar">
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
          <el-radio-group
            v-if="selectedIsPending"
            v-model="decisions[tool.toolCallId]"
            size="small"
          >
            <el-radio-button :value="true">允许</el-radio-button>
            <el-radio-button :value="false">拒绝</el-radio-button>
          </el-radio-group>
          <AppBadge v-else :variant="savedDecision(tool) === '允许' ? 'ok' : 'err'">
            {{ savedDecision(tool) }}
          </AppBadge>
        </header>
        <pre>{{ inputText(tool) }}</pre>
      </section>

      <el-input
        v-if="selectedIsPending"
        v-model="decisionNote"
        type="textarea"
        :rows="2"
        maxlength="1024"
        show-word-limit
        placeholder="审批备注（可选），会随记录长期保留"
      />

      <el-alert
        v-if="selected.resumeStatus === 'FAILED'"
        class="resume-alert"
        :title="selected.resumeError || 'Agent 恢复执行失败'"
        type="error"
        :closable="false"
        show-icon
      />

      <footer class="approval-actions">
        <el-button @click="drawerOpen = false">关闭</el-button>
        <el-button @click="openOriginalConversation">返回原对话</el-button>
        <el-button
          v-if="selectedIsPending"
          type="primary"
          :loading="submitting"
          @click="submit"
        >
          提交审批并后台执行
        </el-button>
      </footer>
    </template>
  </el-drawer>
</template>

<style scoped>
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
.resume-sub {
  display: block;
  margin-top: 3px;
  color: var(--t3);
  font-size: 11.5px;
}
.resume-alert {
  margin-top: var(--s4);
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
