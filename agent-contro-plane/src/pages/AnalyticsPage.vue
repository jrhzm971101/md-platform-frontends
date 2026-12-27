<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import {
  fetchAnalyticsDashboard,
  fetchAuditPage,
  updateModelQuota,
  type AnalyticsQuery,
  type AuditEvent,
  type QuotaRow,
  type QuotaUpdate,
} from '@/api/analytics';
import { listAgents } from '@/api/controlplane';
import { messageOf, notifySuccess } from '@/features/controlplane/feedback';
import { PLATFORM_PERMISSION_WILDCARD, readPlatformPermissions } from '@/lib/auth';
import { formatDateTime, formatDuration, formatRelative, formatTokens } from '@/lib/format';
import PageHeader from '@/components/ui/PageHeader.vue';
import MetricCard from '@/components/ui/MetricCard.vue';
import PaneCard from '@/components/ui/PaneCard.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import DataPager from '@/components/ui/DataPager.vue';
import UsageTrendChart from '@/components/analytics/UsageTrendChart.vue';

type AnalyticsSection = 'model' | 'tools' | 'quota' | 'audit';

const props = defineProps<{
  section?: AnalyticsSection;
}>();

const queryClient = useQueryClient();
const permissions = readPlatformPermissions();
const canManage = computed(() =>
  permissions == null
  || permissions.has(PLATFORM_PERMISSION_WILDCARD)
  || permissions.has('agent:manage'),
);

const section = computed<AnalyticsSection>(() => props.section ?? 'model');
const pageTitle = computed(() => ({
  model: '模型用量',
  tools: '工具与资源',
  quota: '配额与成本',
  audit: '操作审计',
})[section.value]);
const pageSubtitle = computed(() => ({
  model: '查看模型调用次数、RPM/TPM、Token 消耗和成本趋势。',
  tools: '查看本地工具、MCP、Skill 与子 Agent 的运行时使用情况。',
  quota: '维护模型配额、价格和告警阈值，观察今日成本与额度消耗。',
  audit: '追踪平台控制面操作、敏感读取、审批和配置变更。',
})[section.value]);
const range = ref<'1h' | '24h' | '7d' | '30d'>('24h');
const bucketMinutes = ref(5);
const provider = ref('');
const modelKey = ref('');
const agentName = ref('');
const source = ref('');

const rangeMs = computed(() => {
  if (range.value === '1h') return 60 * 60_000;
  if (range.value === '7d') return 7 * 86_400_000;
  if (range.value === '30d') return 30 * 86_400_000;
  return 86_400_000;
});

const query = computed<AnalyticsQuery>(() => {
  const to = Date.now();
  return {
    from: to - rangeMs.value,
    to,
    bucketMinutes: bucketMinutes.value,
    provider: provider.value || undefined,
    modelKey: modelKey.value || undefined,
    agentName: agentName.value || undefined,
    source: source.value || undefined,
  };
});

const {
  data: dashboard,
  isLoading,
  error,
} = useQuery({
  queryKey: computed(() => ['analytics', 'dashboard', query.value]),
  queryFn: () => fetchAnalyticsDashboard(query.value),
});

const { data: agents } = useQuery({
  queryKey: ['agents'],
  queryFn: listAgents,
});

const models = computed(() => dashboard.value?.quotas ?? []);
const providers = computed(() =>
  [...new Set(models.value.map((row) => row.provider).filter(Boolean))].sort(),
);
const series = computed(() => dashboard.value?.series ?? []);
const summary = computed(() => dashboard.value?.summary);
const modelRows = computed(() => dashboard.value?.models ?? []);
const agentRows = computed(() => dashboard.value?.agents ?? []);
const userRows = computed(() => dashboard.value?.users ?? []);
const sourceRows = computed(() => dashboard.value?.sources ?? []);
const toolRows = computed(() => dashboard.value?.tools ?? []);
const resourceRows = computed(() => dashboard.value?.resources ?? []);
const quotaRows = computed(() => dashboard.value?.quotas ?? []);

const sourceLabels: Record<string, string> = {
  console: '控制台',
  wecom: '企业微信',
  feishu: '飞书',
  schedule: '定时任务',
  workflow: '工作流',
};

function sourceLabel(value: string): string {
  if (!value) return '未标注';
  return sourceLabels[value] ?? value;
}

function refresh(): void {
  void queryClient.invalidateQueries({ queryKey: ['analytics'] });
}

function categoryLabel(value: string): string {
  return {
    LOCAL: '本地工具',
    MCP: 'MCP',
    SKILL: 'Skill',
    SUBAGENT: '子 Agent',
  }[value] ?? value;
}

function quotaPercent(used: number, limit: number | null): number {
  if (!limit || limit <= 0) return 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

function costText(value: number, currency = 'CNY'): string {
  return `${currency === 'CNY' ? '¥' : currency + ' '}${Number(value || 0).toFixed(4)}`;
}

function alertVariant(level: string): 'ok' | 'wait' | 'err' | 'off' {
  if (level === 'CRITICAL') return 'err';
  if (level === 'WARNING') return 'wait';
  if (level === 'DISABLED') return 'off';
  return 'ok';
}

// ==================== 配额编辑 ====================

const quotaOpen = ref(false);
const editingQuota = reactive<QuotaUpdate & { modelKey: string; displayName: string }>({
  modelKey: '',
  displayName: '',
  quotaGroup: '',
  rpmLimit: null,
  tpmLimit: null,
  inputPricePerMillion: null,
  outputPricePerMillion: null,
  cachedInputPricePerMillion: null,
  currency: 'CNY',
  warningPercent: 80,
  enabled: true,
});

function editQuota(row: QuotaRow): void {
  Object.assign(editingQuota, {
    modelKey: row.modelKey,
    displayName: row.displayName,
    quotaGroup: row.quotaGroup ?? '',
    rpmLimit: row.rpmLimit,
    tpmLimit: row.tpmLimit,
    inputPricePerMillion: row.inputPricePerMillion,
    outputPricePerMillion: row.outputPricePerMillion,
    cachedInputPricePerMillion: row.cachedInputPricePerMillion,
    currency: row.currency || 'CNY',
    warningPercent: row.warningPercent,
    enabled: row.enabled,
  });
  quotaOpen.value = true;
}

const saveQuota = useMutation({
  mutationFn: () => updateModelQuota(editingQuota.modelKey, {
    quotaGroup: editingQuota.quotaGroup || null,
    rpmLimit: editingQuota.rpmLimit,
    tpmLimit: editingQuota.tpmLimit,
    inputPricePerMillion: editingQuota.inputPricePerMillion,
    outputPricePerMillion: editingQuota.outputPricePerMillion,
    cachedInputPricePerMillion: editingQuota.cachedInputPricePerMillion,
    currency: editingQuota.currency,
    warningPercent: editingQuota.warningPercent,
    enabled: editingQuota.enabled,
  }),
  onSuccess: () => {
    quotaOpen.value = false;
    notifySuccess('配额与价格已保存');
    refresh();
  },
  onError: (err) => ElMessage.error(messageOf(err)),
});

// ==================== 审计 ====================

const auditPage = ref(1);
const auditSize = ref(20);
const auditActor = ref('');
const auditResource = ref('');
const auditStatus = ref('');
const auditAction = ref('');

const auditQuery = computed(() => {
  const to = Date.now();
  return {
    from: to - Math.max(rangeMs.value, 7 * 86_400_000),
    to,
    actor: auditActor.value || undefined,
    resourceType: auditResource.value || undefined,
    action: auditAction.value || undefined,
    status: auditStatus.value || undefined,
    page: auditPage.value,
    size: auditSize.value,
  };
});

const {
  data: auditData,
  isLoading: auditLoading,
  error: auditError,
} = useQuery({
  queryKey: computed(() => ['analytics', 'audit', auditQuery.value]),
  queryFn: () => fetchAuditPage(auditQuery.value),
  enabled: computed(() => section.value === 'audit' && canManage.value),
});

const auditRows = computed(() => auditData.value?.items ?? []);

function auditStatusLabel(event: AuditEvent): string {
  return event.status === 'SUCCESS' ? '成功' : '失败';
}

function resetAudit(): void {
  auditActor.value = '';
  auditResource.value = '';
  auditStatus.value = '';
  auditAction.value = '';
  auditPage.value = 1;
}
</script>

<template>
  <PageHeader
    :title="pageTitle"
    :subtitle="pageSubtitle"
  >
    <template #actions>
      <el-button @click="refresh">刷新</el-button>
    </template>
  </PageHeader>

  <section v-if="section !== 'audit'" class="filters">
    <el-radio-group v-model="range" @change="refresh">
      <el-radio-button value="1h">近 1 小时</el-radio-button>
      <el-radio-button value="24h">近 24 小时</el-radio-button>
      <el-radio-button value="7d">近 7 天</el-radio-button>
      <el-radio-button value="30d">近 30 天</el-radio-button>
    </el-radio-group>
    <el-select v-model="bucketMinutes" style="width: 120px" @change="refresh">
      <el-option label="1 分钟粒度" :value="1" />
      <el-option label="5 分钟粒度" :value="5" />
      <el-option label="1 小时粒度" :value="60" />
    </el-select>
    <el-select v-model="provider" clearable placeholder="厂商" style="width: 140px" @change="refresh">
      <el-option v-for="item in providers" :key="item!" :label="item" :value="item" />
    </el-select>
    <el-select v-model="modelKey" clearable filterable placeholder="模型" style="width: 180px" @change="refresh">
      <el-option v-for="item in models" :key="item.modelKey" :label="item.displayName" :value="item.modelKey" />
    </el-select>
    <el-select v-model="agentName" clearable filterable placeholder="Agent" style="width: 190px" @change="refresh">
      <el-option
        v-for="item in agents ?? []"
        :key="item.agentName"
        :label="item.displayName || item.agentName"
        :value="item.agentName"
      />
    </el-select>
    <el-select v-model="source" clearable placeholder="来源" style="width: 132px" @change="refresh">
      <el-option v-for="(label, key) in sourceLabels" :key="key" :label="label" :value="key" />
    </el-select>
  </section>

  <template v-if="section === 'model'">
      <div v-if="isLoading" class="loading">加载中…</div>
      <EmptyState v-else-if="error" title="读不到运营统计" :hint="messageOf(error)" />
      <template v-else-if="dashboard && summary">
        <div class="metrics">
          <MetricCard label="模型请求" :value="formatTokens(summary.requests)" />
          <MetricCard label="总 Token" :value="formatTokens(summary.totalTokens)" />
          <MetricCard label="当前 RPM" :value="String(summary.currentRpm)" />
          <MetricCard label="当前 TPM" :value="formatTokens(summary.currentTpm)" />
          <MetricCard label="错误率" :value="`${summary.errorRate.toFixed(2)}%`" />
          <MetricCard label="估算成本" :value="costText(summary.estimatedCost)" />
        </div>

        <div class="charts">
          <UsageTrendChart
            title="请求趋势"
            :rows="series"
            :series="[
              { key: 'requests', label: '请求数', color: '#4f7cff' },
              { key: 'errors', label: '失败数', color: '#df5c5c' },
            ]"
          />
          <UsageTrendChart
            title="Token 趋势"
            :rows="series"
            :series="[
              { key: 'totalTokens', label: '总 Token', color: '#36a269' },
            ]"
          />
        </div>

        <TableCard title="模型用量" :count="modelRows.length">
          <el-table :data="modelRows">
            <el-table-column label="模型" min-width="180">
              <template #default="{ row }">
                <b>{{ row.displayName }}</b>
                <span class="sub mono">{{ row.provider || '—' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="请求" width="100" align="right">
              <template #default="{ row }">{{ formatTokens(row.requests) }}</template>
            </el-table-column>
            <el-table-column label="输入 Token" width="120" align="right">
              <template #default="{ row }">{{ formatTokens(row.inputTokens) }}</template>
            </el-table-column>
            <el-table-column label="输出 Token" width="120" align="right">
              <template #default="{ row }">{{ formatTokens(row.outputTokens) }}</template>
            </el-table-column>
            <el-table-column label="总 Token" width="120" align="right">
              <template #default="{ row }">{{ formatTokens(row.totalTokens) }}</template>
            </el-table-column>
            <el-table-column label="错误" width="90" align="right">
              <template #default="{ row }">{{ row.errors }}</template>
            </el-table-column>
            <el-table-column label="平均耗时" width="110" align="right">
              <template #default="{ row }">{{ formatDuration(row.averageLatencyMs) }}</template>
            </el-table-column>
            <el-table-column label="估算成本" width="120" align="right">
              <template #default="{ row }">{{ costText(row.estimatedCost) }}</template>
            </el-table-column>
          </el-table>
        </TableCard>

        <div class="dimension-grid">
          <PaneCard title="Agent 消耗">
            <div v-for="row in agentRows" :key="row.key" class="rank">
              <span class="rank__name">{{ row.label || '未标注' }}</span>
              <span>{{ formatTokens(row.totalTokens) }}</span>
            </div>
            <EmptyState v-if="agentRows.length === 0" title="还没有 Agent 消耗" />
          </PaneCard>
          <PaneCard title="用户消耗">
            <div v-for="row in userRows" :key="row.key" class="rank">
              <span class="rank__name mono">{{ row.label || '匿名' }}</span>
              <span>{{ formatTokens(row.totalTokens) }}</span>
            </div>
            <EmptyState v-if="userRows.length === 0" title="还没有用户消耗" />
          </PaneCard>
          <PaneCard title="入口来源">
            <div v-for="row in sourceRows" :key="row.key" class="rank">
              <span class="rank__name">{{ sourceLabel(row.label) }}</span>
              <span>{{ formatTokens(row.requests) }} 次</span>
            </div>
            <EmptyState v-if="sourceRows.length === 0" title="还没有入口来源数据" />
          </PaneCard>
        </div>
      </template>
  </template>

  <template v-else-if="section === 'tools'">
      <div v-if="isLoading" class="loading">加载中…</div>
      <EmptyState v-else-if="error" title="读不到工具统计" :hint="messageOf(error)" />
      <template v-else>
        <TableCard title="工具调用排行" :count="toolRows.length">
          <el-table :data="toolRows">
            <el-table-column prop="name" label="工具" min-width="220" />
            <el-table-column label="分类" width="110">
              <template #default="{ row }"><AppBadge variant="managed">{{ categoryLabel(row.category) }}</AppBadge></template>
            </el-table-column>
            <el-table-column prop="resourceName" label="MCP / 资源" min-width="160">
              <template #default="{ row }">{{ row.resourceName || '—' }}</template>
            </el-table-column>
            <el-table-column prop="calls" label="调用次数" width="110" align="right" />
            <el-table-column prop="errors" label="失败" width="90" align="right" />
            <el-table-column label="平均耗时" width="120" align="right">
              <template #default="{ row }">{{ formatDuration(row.averageDurationMs) }}</template>
            </el-table-column>
            <el-table-column label="最近调用" width="140">
              <template #default="{ row }">{{ formatRelative(new Date(row.lastCalledAtMs).toISOString()) }}</template>
            </el-table-column>
          </el-table>
          <EmptyState v-if="toolRows.length === 0" title="还没有工具调用数据" />
        </TableCard>

        <TableCard title="Skill / MCP 使用" :count="resourceRows.length">
          <el-table :data="resourceRows">
            <el-table-column label="类型" width="100">
              <template #default="{ row }">{{ row.resourceType === 'SKILL' ? 'Skill' : 'MCP' }}</template>
            </el-table-column>
            <el-table-column prop="resourceName" label="资源" min-width="200" />
            <el-table-column prop="agentName" label="Agent" min-width="180" />
            <el-table-column prop="loads" label="加载次数" width="110" align="right" />
            <el-table-column prop="calls" label="实际调用" width="110" align="right" />
            <el-table-column label="最近使用" width="150">
              <template #default="{ row }">{{ formatRelative(new Date(row.lastUsedAtMs).toISOString()) }}</template>
            </el-table-column>
          </el-table>
          <EmptyState v-if="resourceRows.length === 0" title="还没有 Skill / MCP 使用数据" />
        </TableCard>
      </template>
  </template>

  <template v-else-if="section === 'quota'">
      <div v-if="isLoading" class="loading">加载中…</div>
      <EmptyState v-else-if="error" title="读不到配额数据" :hint="messageOf(error)" />
      <TableCard v-else title="模型配额" :count="quotaRows.length">
        <el-table :data="quotaRows">
          <el-table-column label="模型" min-width="180">
            <template #default="{ row }">
              <b>{{ row.displayName }}</b>
              <span class="sub mono">{{ row.provider || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="RPM" width="180">
            <template #default="{ row }">
              <div class="quota">
                <span>{{ row.currentRpm }} / {{ row.rpmLimit ?? '不限' }}</span>
                <el-progress :percentage="quotaPercent(row.currentRpm, row.rpmLimit)" :show-text="false" />
              </div>
            </template>
          </el-table-column>
          <el-table-column label="TPM" width="200">
            <template #default="{ row }">
              <div class="quota">
                <span>{{ formatTokens(row.currentTpm) }} / {{ row.tpmLimit ? formatTokens(row.tpmLimit) : '不限' }}</span>
                <el-progress :percentage="quotaPercent(row.currentTpm, row.tpmLimit)" :show-text="false" />
              </div>
            </template>
          </el-table-column>
          <el-table-column label="今日 Token" width="120" align="right">
            <template #default="{ row }">{{ formatTokens(row.todayTokens) }}</template>
          </el-table-column>
          <el-table-column label="今日成本" width="120" align="right">
            <template #default="{ row }">{{ costText(row.todayCost, row.currency) }}</template>
          </el-table-column>
          <el-table-column label="状态" width="100">
            <template #default="{ row }">
              <AppBadge :variant="alertVariant(row.alertLevel)">{{ row.alertLevel }}</AppBadge>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="90" align="right">
            <template #default="{ row }">
              <el-button v-if="canManage" link type="primary" @click="editQuota(row)">配置</el-button>
            </template>
          </el-table-column>
        </el-table>
      </TableCard>
  </template>

  <template v-else-if="section === 'audit'">
    <EmptyState v-if="!canManage" title="没有审计查看权限" hint="需要 agent:manage 权限。" />
    <template v-else>
      <section class="audit-filters">
        <el-input v-model="auditActor" clearable placeholder="操作人" style="width: 160px" @keyup.enter="auditPage = 1" />
        <el-select v-model="auditResource" clearable placeholder="资源类型" style="width: 160px">
          <el-option
            v-for="item in ['AGENT','MODEL','PROMPT','SKILL','MCP','TOOL_APPROVAL','PERMISSION_RULE','DATA_ROLE','SESSION','WORKFLOW','SCHEDULE','CHANNEL','WORKSPACE','ENVIRONMENT','EVALUATION','STATE_STORE','MODEL_QUOTA']"
            :key="item"
            :label="item"
            :value="item"
          />
        </el-select>
        <el-select v-model="auditAction" clearable placeholder="操作" style="width: 150px">
          <el-option
            v-for="item in ['CREATE','UPDATE','DELETE','ARCHIVE','UNARCHIVE','CANCEL','REGENERATE','PUBLISH','ROLLBACK','RELOAD','DECIDE','READ','UPDATE_QUOTA']"
            :key="item"
            :label="item"
            :value="item"
          />
        </el-select>
        <el-select v-model="auditStatus" clearable placeholder="结果" style="width: 120px">
          <el-option label="成功" value="SUCCESS" />
          <el-option label="失败" value="FAILED" />
        </el-select>
        <el-button @click="auditPage = 1">查询</el-button>
        <el-button @click="resetAudit">重置</el-button>
      </section>

      <TableCard title="审计记录" :count="auditData?.total ?? 0">
        <el-table v-loading="auditLoading" :data="auditRows">
          <el-table-column type="expand" width="42">
            <template #default="{ row }">
              <dl class="audit-detail">
                <div><dt>Request ID</dt><dd class="mono">{{ row.requestId || '—' }}</dd></div>
                <div><dt>Trace ID</dt><dd class="mono">{{ row.traceId || '—' }}</dd></div>
                <div><dt>来源 IP</dt><dd class="mono">{{ row.clientIp || '—' }}</dd></div>
                <div><dt>错误详情</dt><dd>{{ row.detail || '—' }}</dd></div>
              </dl>
            </template>
          </el-table-column>
          <el-table-column label="时间" width="150">
            <template #default="{ row }">{{ formatDateTime(new Date(row.occurredAtMs).toISOString()) }}</template>
          </el-table-column>
          <el-table-column prop="actor" label="操作人" width="120" />
          <el-table-column prop="resourceType" label="资源" width="130" />
          <el-table-column prop="resourceKey" label="对象" min-width="150">
            <template #default="{ row }">{{ row.resourceKey || '—' }}</template>
          </el-table-column>
          <el-table-column prop="action" label="操作" width="120" />
          <el-table-column label="结果" width="110">
            <template #default="{ row }">
              <AppBadge :variant="row.status === 'SUCCESS' ? 'ok' : 'err'">
                {{ auditStatusLabel(row) }} {{ row.httpStatus || '' }}
              </AppBadge>
            </template>
          </el-table-column>
          <el-table-column prop="path" label="请求路径" min-width="260" show-overflow-tooltip />
          <el-table-column label="耗时" width="100" align="right">
            <template #default="{ row }">{{ formatDuration(row.durationMs) }}</template>
          </el-table-column>
          <el-table-column label="Request ID" min-width="190">
            <template #default="{ row }"><span class="mono">{{ row.requestId || '—' }}</span></template>
          </el-table-column>
        </el-table>
        <EmptyState v-if="!auditLoading && auditRows.length === 0" title="没有符合条件的审计记录" />
      </TableCard>
      <EmptyState v-if="auditError" title="读不到审计记录" :hint="messageOf(auditError)" />
      <DataPager
        v-if="(auditData?.total ?? 0) > 0"
        v-model:page="auditPage"
        v-model:page-size="auditSize"
        :total="auditData?.total ?? 0"
      />
    </template>
  </template>

  <el-dialog v-model="quotaOpen" :title="`配置配额 · ${editingQuota.displayName}`" width="640px">
    <el-form label-position="top" class="quota-form">
      <el-form-item label="配额组" class="span-2">
        <el-input v-model="editingQuota.quotaGroup" placeholder="相同 API Key 的模型可用同一配额组" />
      </el-form-item>
      <el-form-item label="RPM 上限">
        <el-input-number v-model="editingQuota.rpmLimit" :min="0" :step="10" />
      </el-form-item>
      <el-form-item label="TPM 上限">
        <el-input-number v-model="editingQuota.tpmLimit" :min="0" :step="1000" />
      </el-form-item>
      <el-form-item label="输入价格 / 百万 Token">
        <el-input-number v-model="editingQuota.inputPricePerMillion" :min="0" :step="0.1" :precision="4" />
      </el-form-item>
      <el-form-item label="输出价格 / 百万 Token">
        <el-input-number v-model="editingQuota.outputPricePerMillion" :min="0" :step="0.1" :precision="4" />
      </el-form-item>
      <el-form-item label="缓存输入价格">
        <el-input-number v-model="editingQuota.cachedInputPricePerMillion" :min="0" :step="0.1" :precision="4" />
      </el-form-item>
      <el-form-item label="告警阈值">
        <el-input-number v-model="editingQuota.warningPercent" :min="1" :max="100" />
        <span class="unit">%</span>
      </el-form-item>
      <el-form-item label="启用" class="span-2">
        <el-switch v-model="editingQuota.enabled" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="quotaOpen = false">取消</el-button>
      <el-button type="primary" :loading="saveQuota.isPending.value" @click="saveQuota.mutate()">保存</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.quota-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 var(--s4);
}
.quota-form .span-2 {
  grid-column: 1 / -1;
}
.filters,
.audit-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 16px;
}

.audit-detail {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 24px;
  margin: 0;
  padding: 10px 18px;
}
.audit-detail div {
  min-width: 0;
}
.audit-detail dt {
  margin-bottom: 3px;
  color: var(--t3);
  font-size: 11px;
}
.audit-detail dd {
  margin: 0;
  color: var(--t1);
  font-size: 12.5px;
  overflow-wrap: anywhere;
}

.metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.charts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(430px, 1fr));
  gap: 14px;
  margin-bottom: 16px;
}

.dimension-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 14px;
  margin-top: 16px;
}

.rank {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 9px 0;
  border-bottom: 1px solid var(--bd);
  font-size: 12.5px;
}

.rank:last-child {
  border-bottom: 0;
}

.rank__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sub {
  display: block;
  margin-top: 2px;
  color: var(--t3);
  font-size: 11px;
}

.loading {
  padding: 64px;
  text-align: center;
  color: var(--t3);
}

.quota {
  display: grid;
  gap: 5px;
  font-size: 11.5px;
}

.unit {
  margin-left: 8px;
  color: var(--t3);
}

.tabs :deep(.el-tabs__content) {
  overflow: visible;
}

@media (max-width: 900px) {
  .quota-form {
    grid-template-columns: minmax(0, 1fr);
  }
  .quota-form .span-2 {
    grid-column: auto;
  }
}
</style>
