<script setup lang="ts">
import { computed } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import { fetchOverview, type ChangeItem } from '@/api/overview';
import { listAgents } from '@/api/controlplane';
import { queryKeys } from '@/lib/queryKeys';
import { formatDateTime, formatDuration, formatRelative, formatTokens } from '@/lib/format';
import { agentDisplayName } from '@/lib/agentDisplay';
import PageHeader from '@/components/ui/PageHeader.vue';
import MetricCard from '@/components/ui/MetricCard.vue';
import PaneCard from '@/components/ui/PaneCard.vue';
import TableCard from '@/components/ui/TableCard.vue';
import RunItemList from '@/components/ui/RunItemList.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import AppCard from '@/components/ui/AppCard.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import AppNote from '@/components/ui/AppNote.vue';
import type { BadgeVariant, RunItem } from '@/components/ui/types';

const router = useRouter();
const queryClient = useQueryClient();

const { data, isLoading, error } = useQuery({
  queryKey: queryKeys.overview,
  queryFn: fetchOverview,
});
const { data: agents } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });
const displayNameOf = computed(() => agentDisplayName(agents.value));
const agentNamePairs = computed(() =>
  [...(agents.value ?? [])]
    .filter((row) => row.displayName.trim())
    .sort((a, b) => b.agentName.length - a.agentName.length)
    .map((row) => [row.agentName, row.displayName.trim()] as const),
);

function localizeAgentText(value: string): string {
  return agentNamePairs.value.reduce(
    (text, [agentName, displayName]) => text.split(agentName).join(displayName),
    value,
  );
}

const STATUS_TEXT: Record<string, string> = {
  running: '运行中',
  success: '成功',
  failed: '失败',
  cancelled: '已取消',
  timeout: '超时',
  rejected: '已拒绝',
};

const TYPE_TEXT: Record<string, string> = {
  AGENT: '智能体',
  PROMPT: 'Prompt',
  SKILL: 'Skill',
  MCP: 'MCP',
  CHANNEL: '渠道',
  MODEL: '模型',
};

const deltaBadge = computed<{ text: string; variant: BadgeVariant } | undefined>(() => {
  const stats = data.value?.metrics.executionsToday;
  if (!stats) return undefined;
  if (stats.yesterdayTotal === 0) {
    return stats.total === 0
      ? { text: '与昨日持平', variant: 'off' }
      : { text: '昨日无执行', variant: 'wait' };
  }
  const diff = stats.total - stats.yesterdayTotal;
  if (diff === 0) return { text: '与昨日持平', variant: 'off' };
  const percent = Math.round((diff / stats.yesterdayTotal) * 100);
  return diff > 0
    ? { text: `较昨日 +${percent}%`, variant: 'ok' }
    : { text: `较昨日 ${percent}%`, variant: 'wait' };
});

const executionFooter = computed(() => {
  const stats = data.value?.metrics.executionsToday;
  if (!stats) return '';
  return `成功 ${stats.success} · 失败 ${stats.failed} · 运行中 ${stats.running}`;
});

const finishedCount = computed(() => {
  const stats = data.value?.metrics.executionsToday;
  if (!stats) return 0;
  return stats.success + stats.failed + stats.cancelled + stats.timedOut + stats.rejected;
});

const successRateText = computed(() => {
  const stats = data.value?.metrics.executionsToday;
  if (!stats || finishedCount.value === 0) return '—';
  return `${Math.round((stats.success * 100) / finishedCount.value)}%`;
});

const successRateFooter = computed(() => {
  const stats = data.value?.metrics.executionsToday;
  if (!stats || finishedCount.value === 0) return '今日暂无已结束执行';
  const abnormal = stats.failed + stats.timedOut + stats.rejected;
  return `成功 ${stats.success} / 已结束 ${finishedCount.value}${abnormal ? ` · 异常 ${abnormal}` : ''}`;
});

const successRateBadge = computed<{ text: string; variant: BadgeVariant } | undefined>(() => {
  const stats = data.value?.metrics.executionsToday;
  if (!stats || finishedCount.value === 0) return undefined;
  const abnormal = stats.failed + stats.timedOut + stats.rejected;
  return abnormal > 0
    ? { text: `${abnormal} 次异常`, variant: 'err' }
    : { text: '终态正常', variant: 'ok' };
});

const p95Text = computed(() => {
  const metrics = data.value?.metrics;
  if (!metrics || metrics.executionsToday.total === 0) return '—';
  return formatDuration(metrics.latency.p95Ms);
});

const latencyFooter = computed(() => {
  const metrics = data.value?.metrics;
  if (!metrics || metrics.executionsToday.total === 0) return '今日暂无执行';
  const average = formatDuration(metrics.latency.averageMs);
  const slowest = metrics.latency.slowestAgent
    ? `${displayNameOf.value(metrics.latency.slowestAgent)} ${formatDuration(metrics.latency.slowestMs)}`
    : '—';
  return `平均 ${average} · 最慢 ${slowest}`;
});

const enabledAgentsFooter = computed(() => {
  const stats = data.value?.metrics.agents;
  if (!stats) return '';
  return `Harness ${stats.harness} · React ${stats.react} · 已发布 ${stats.published}`;
});

const defaultModelText = computed(() =>
  data.value?.metrics.models.defaultKey ? '已设置默认模型' : '使用系统默认模型',
);

const attention = computed<RunItem[]>(() =>
  (data.value?.attention ?? []).map((item, index) => ({
    id: `attention-${index}`,
    title: localizeAgentText(item.title),
    meta: localizeAgentText(item.meta),
    note: localizeAgentText(item.detail),
    tone: item.tone,
  })),
);

function changeLine(change: ChangeItem): string {
  const type = TYPE_TEXT[change.resourceType] ?? change.resourceType;
  return `${type} ${change.action}`;
}

function openRun(runId: string): void {
  void router.push(`/traces/${runId}`);
}
</script>

<template>
  <div v-if="isLoading" class="loading">加载中…</div>

  <AppCard v-else-if="error">
    <EmptyState title="读不到概览" :hint="(error as Error).message" />
  </AppCard>

  <template v-else-if="data">
    <PageHeader
      title="运行总览"
      subtitle="查看今日执行表现、异常事项和智能体运行资源。"
    >
      <template #meta>
        <span class="updated-at">数据生成于 {{ formatRelative(data.generatedAtMs) }}</span>
      </template>
      <template #actions>
        <el-button @click="queryClient.invalidateQueries({ queryKey: queryKeys.overview })">
          刷新
        </el-button>
        <el-button @click="router.push('/analytics/model-usage')">用量分析</el-button>
        <el-button type="primary" @click="router.push('/agents')">新建智能体</el-button>
      </template>
    </PageHeader>

    <PaneCard
      v-if="attention.length > 0"
      class="attention-panel"
      title="需要处理"
      :right="`${attention.length} 项`"
    >
      <RunItemList :items="attention" />
    </PaneCard>
    <AppNote v-else class="all-clear">
      <b>当前没有需要处理的事项。</b>
      引用关系、近期失败和未发布配置均未发现异常。
    </AppNote>

    <section class="metric-grid" aria-label="今日运行指标">
      <MetricCard
        label="今日执行"
        :value="String(data.metrics.executionsToday.total)"
        :badge="deltaBadge"
        :footer="executionFooter"
      />
      <MetricCard
        label="执行成功率"
        :value="successRateText"
        :badge="successRateBadge"
        :footer="successRateFooter"
      />
      <MetricCard
        label="P95 耗时"
        :value="p95Text"
        :footer="latencyFooter"
      />
      <MetricCard
        label="已启用智能体"
        :value="String(data.metrics.agents.enabled)"
        :badge="{ text: `共 ${data.metrics.agents.total} 个`, variant: 'managed' }"
        :footer="enabledAgentsFooter"
      />
    </section>

    <div class="overview-grid">
      <div class="stack">
        <TableCard
          title="最近执行"
          :count="data.runs.length"
        >
          <template #actions>
            <el-button link type="primary" @click="router.push('/traces')">
              查看全部
            </el-button>
          </template>
          <EmptyState
            v-if="data.runs.length === 0"
            title="运行时注册表里还没有执行记录"
            hint="新任务开始后，这里会显示最近的运行状态和耗时。"
          />
          <el-table
            v-else
            :data="data.runs"
            @row-click="(row: Record<string, any>) => openRun(row.runId)"
          >
            <el-table-column label="智能体" min-width="220">
              <template #default="{ row }">
                <span class="strong">{{ displayNameOf(row.agentId) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="120">
              <template #default="{ row }">
                <span class="row inline">
                  <StatusDot :tone="row.tone" />
                  {{ STATUS_TEXT[row.status] ?? row.status }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="开始时间" width="170">
              <template #default="{ row }">
                {{ formatDateTime(row.startedAt) }}
              </template>
            </el-table-column>
            <el-table-column label="耗时" width="100" align="right">
              <template #default="{ row }">
                <span class="mono">{{ formatDuration(row.durationMs) }}</span>
              </template>
            </el-table-column>
          </el-table>
        </TableCard>

        <PaneCard title="运行资源" right="今日">
          <div class="resource-grid">
            <article class="resource-item">
              <span>今日 Token</span>
              <b>{{ formatTokens(data.metrics.tokens.today) }}</b>
              <small>模型输入与输出总量</small>
            </article>
            <article class="resource-item">
              <span>缓存命中率</span>
              <b>{{ data.metrics.tokens.cacheHitRate }}</b>
              <small>命中 Token / 输入 Token</small>
            </article>
            <article class="resource-item">
              <span>工具能力</span>
              <b>本地 {{ data.metrics.tools.local }}</b>
              <small>
                MCP 启用 {{ data.metrics.tools.mcpEnabled }} / 共
                {{ data.metrics.tools.mcpServers }}
              </small>
            </article>
            <article class="resource-item">
              <span>模型配置</span>
              <b>{{ data.metrics.models.enabled }} / {{ data.metrics.models.total }}</b>
              <small>{{ defaultModelText }}</small>
            </article>
          </div>
        </PaneCard>
      </div>

      <div class="stack">
        <PaneCard title="配置覆盖" right="发布 / 引用 / 启用">
          <p class="pane-note">反映配置完整度，不代表实时运行状态。</p>
          <div v-for="bar in data.health" :key="bar.label" class="hbar">
            <div class="hlbl">{{ bar.label }}</div>
            <div class="hbar-track"><i :style="{ width: `${Math.round(bar.ratio * 100)}%` }" /></div>
            <div class="hval">{{ bar.value }}</div>
          </div>
        </PaneCard>

        <PaneCard title="最近发布">
          <div v-if="data.changes.length === 0" class="hint">还没有发布或回滚记录。</div>
          <div
            v-for="change in data.changes"
            :key="`${change.resourceType}-${change.subject}-${change.atMs}`"
            class="change"
          >
            <div class="change__r1">
              <b>{{ localizeAgentText(change.subject) }}</b>
              <span class="spacer" />
              <span class="change__t">{{ formatRelative(change.atMs) }}</span>
            </div>
            <div class="change__r2">
              {{ changeLine(change) }}
              <AppBadge variant="managed">{{ change.actor || '控制台' }}</AppBadge>
            </div>
            <div v-if="change.note" class="change__note" :title="change.note">
              {{ change.note }}
            </div>
          </div>
        </PaneCard>
      </div>
    </div>
  </template>
</template>

<style scoped>
.updated-at {
  display: block;
  margin-top: 6px;
  color: var(--t3);
  font-size: 12.5px;
}

.attention-panel,
.all-clear {
  margin-bottom: var(--s5);
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--s4);
  margin-bottom: var(--s5);
}

.overview-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(320px, 0.55fr);
  gap: var(--s4);
  align-items: start;
}

.resource-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s3);
}

.resource-item {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: var(--s4);
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}

.resource-item span {
  color: var(--t3);
  font-size: 12.5px;
}

.resource-item b {
  margin-top: var(--s2);
  color: var(--t1);
  font-size: 20px;
  font-weight: 620;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}

.resource-item small {
  margin-top: 5px;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.5;
}

.pane-note {
  margin: 0 0 var(--s4);
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.6;
}

.hbar {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-bottom: 11px;
}

.hbar:last-of-type {
  margin-bottom: 0;
}

.hlbl {
  width: 116px;
  color: var(--t2);
  font-size: 13.5px;
}

.hbar-track {
  position: relative;
  flex: 1;
  height: 6px;
  overflow: hidden;
  border-radius: var(--r-xs);
  background: var(--panel-sunken);
}

.hbar-track i {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  border-radius: var(--r-xs);
  background: var(--pri);
}

.hval {
  width: 56px;
  color: var(--t3);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.change {
  padding: 9px 0;
  border-bottom: 1px solid var(--bd-soft);
}

.change:last-child {
  border-bottom: none;
}

.change__r1 {
  display: flex;
  align-items: center;
  gap: var(--s2);
}

.change__r1 b {
  overflow: hidden;
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.change__t {
  color: var(--t3);
  font-size: 12.5px;
  white-space: nowrap;
}

.change__r2 {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-top: 3px;
  color: var(--t3);
  font-size: 12.5px;
}

.change__note {
  display: -webkit-box;
  margin-top: 3px;
  overflow: hidden;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.6;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

@media (max-width: 1180px) {
  .metric-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .overview-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 720px) {
  .metric-grid,
  .resource-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
