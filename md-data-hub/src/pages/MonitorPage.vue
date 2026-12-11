<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import { fetchAlerts, fetchMonitor } from '@/api/alerts';
import { fetchRules } from '@/api/rules';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { formatRelative } from '@/lib/format';
import type { AlertLevel, MonitorCard } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import MetricCard from '@/components/ui/MetricCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import LevelBadge from '@/components/ui/LevelBadge.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import AiAnalysisDialog from '@/components/AiAnalysisDialog.vue';

const router = useRouter();

const { data, isLoading } = useQuery({
  queryKey: computed(() => queryKeys.monitor()),
  queryFn: () => fetchMonitor(scope.value.project),
});
const alertsQuery = useQuery({
  queryKey: computed(() => queryKeys.alerts()),
  queryFn: () => fetchAlerts(scope.value.project),
});
const rulesQuery = useQuery({
  queryKey: computed(() => queryKeys.rules()),
  queryFn: () => fetchRules(scope.value.project),
});

const level = ref('all');
const keyword = ref('');
const onlyFiring = ref(false);

const cards = computed(() => data.value?.cards ?? []);
const summary = computed(() => data.value?.summary ?? []);

const firingTotal = computed(() => summary.value.reduce((sum, item) => sum + item.activeCount, 0));

const LEVEL_TONE: Record<AlertLevel, 'err' | 'warn' | 'neutral' | 'pri'> = {
  P0: 'err',
  P1: 'warn',
  P2: 'neutral',
  P3: 'pri',
};

const levelChips = computed(() => [
  { key: 'all', label: '全部级别', count: cards.value.length },
  ...summary.value.map((item) => ({
    key: item.level,
    label: item.level,
    count: cards.value.filter((card) => card.level === item.level).length,
  })),
]);

const visible = computed(() => {
  const text = keyword.value.trim().toLowerCase();
  return cards.value.filter((card) => {
    if (level.value !== 'all' && card.level !== level.value) return false;
    if (onlyFiring.value && !card.firing) return false;
    if (!text) return true;
    return `${card.ruleName} ${card.relatedIndicators.join(' ')} ${card.conditionText}`
      .toLowerCase()
      .includes(text);
  });
});

const isFiltered = computed(() => Boolean(keyword.value || onlyFiring.value || level.value !== 'all'));

function reset() {
  level.value = 'all';
  keyword.value = '';
  onlyFiring.value = false;
}

/** 卡片上的「查看告警」把关键字带到告警页，用户到了那边能看到完整列表。 */
function goAlerts(card: MonitorCard) {
  router.push({ path: '/alerts', query: { kw: card.ruleName } });
}

/* ---------------- AI 归因 ---------------- */
const aiOpen = ref(false);
const aiAlertId = ref<number | null>(null);

/**
 * 卡片本身不直接带告警 id（一条规则可能同时有多条活动告警），
 * 所以点「AI 分析」时取该规则最近的一条活动告警来做归因。
 */
function analyze(card: MonitorCard) {
  const hit = (alertsQuery.data.value ?? [])
    .filter((item) => item.ruleId === card.ruleId && item.status === 'ACTIVE')
    .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0];
  if (!hit) {
    goAlerts(card);
    return;
  }
  aiAlertId.value = hit.id;
  aiOpen.value = true;
}

const ruleOf = (ruleId: number) => (rulesQuery.data.value ?? []).find((item) => item.id === ruleId);
</script>

<template>
  <PageHeader
    title="核心指标监控"
    subtitle="查看规则触发状态与当前告警。"
  >
    <template #actions>
      <el-button @click="router.push('/rules')">规则管理</el-button>
      <el-button type="primary" @click="router.push('/alerts')">查看全部告警</el-button>
    </template>
  </PageHeader>

  <div class="grid-metrics mb">
    <MetricCard
      v-for="item in summary"
      :key="item.level"
      :label="`${item.level} 活动告警`"
      :value="String(item.activeCount)"
      :badge="{
        text: item.activeCount > 0 ? '触发中' : '平稳',
        variant: item.activeCount > 0 ? LEVEL_TONE[item.level] : 'ok',
      }"
      :footer="`共 ${cards.filter((card) => card.level === item.level).length} 条可用规则`"
    />
  </div>

  <FilterBar :result="{ count: visible.length, total: cards.length, noun: '条规则' }">
    <template #chips>
      <FilterChips v-model="level" :items="levelChips" label="风险级别" />
    </template>
    <FilterField label="关键字" width="260px">
      <el-input v-model="keyword" placeholder="规则名 / 指标名 / 条件" clearable />
    </FilterField>
    <FilterField label="只看" width="140px">
      <el-select v-model="onlyFiring" placeholder="">
        <el-option :value="false" label="全部规则" />
        <el-option :value="true" :label="`仅触发中（${firingTotal}）`" />
      </el-select>
    </FilterField>
    <template #actions>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
    </template>
  </FilterBar>

  <div v-if="isLoading" class="loading">加载中…</div>
  <EmptyState
    v-else-if="visible.length === 0"
    title="没有符合条件的规则"
    hint="当前筛选没有命中任何规则，清空条件或换个级别再看。"
  >
    <template #action><el-button @click="reset">重置筛选</el-button></template>
  </EmptyState>

  <div v-else class="grid-cards">
    <article
      v-for="card in visible"
      :key="card.ruleId"
      class="mc"
      :class="[`lv-${card.level.toLowerCase()}`, { firing: card.firing }]"
    >
      <header class="mc__hd">
        <h3>{{ card.ruleName }}</h3>
        <LevelBadge :level="card.level" compact />
      </header>

      <div class="mc__meta">
        <span class="tag-chip">{{ card.project }}</span>
        <span class="tag-chip">{{ card.cycle }}</span>
        <span class="tag-chip">连中 {{ ruleOf(card.ruleId)?.hitTimes ?? 1 }} 次</span>
      </div>

      <div v-if="card.relatedIndicators.length" class="mc__inds">
        <span class="mc__lb">关联：</span>
        <span
          v-for="name in card.relatedIndicators.slice(0, 2)"
          :key="name"
          class="ind-chip"
        >
          {{ name }}
        </span>
        <span
          v-if="card.relatedIndicators.length > 2"
          class="ind-chip"
          :title="card.relatedIndicators.slice(2).join('、')"
        >
          +{{ card.relatedIndicators.length - 2 }}
        </span>
      </div>

      <p class="mc__cond mono">{{ card.conditionText }}</p>

      <footer class="mc__ft">
        <span class="mc__st">
          <StatusDot :tone="card.tone" :pulse="card.firing" />
          <template v-if="card.firing">
            <b>{{ card.activeCount }}</b> 条活动告警 · {{ formatRelative(card.lastTriggerAt) }}
          </template>
          <template v-else>暂无活动告警</template>
        </span>
        <div class="mc__act">
          <el-button text @click="analyze(card)">AI 分析</el-button>
          <el-button text @click="goAlerts(card)">告警</el-button>
        </div>
      </footer>
    </article>
  </div>

  <AiAnalysisDialog v-model="aiOpen" :alert-id="aiAlertId" />
</template>

<style scoped>
/* 卡片左侧 3px 级别色条：一屏几十张卡时，色条比徽标更快被扫到 */
.mc {
  display: flex;
  flex-direction: column;
  padding: var(--s4);
  padding-left: calc(var(--s4) - 3px);
  background: var(--panel);
  border: 1px solid var(--bd);
  border-left: 3px solid var(--bd-strong);
  border-radius: var(--r-lg);
  transition: border-color var(--dur) var(--ease);
}
.mc.firing {
  border-color: var(--bd);
}
.mc.lv-p0 {
  border-left-color: var(--lv0);
}
.mc.lv-p1 {
  border-left-color: var(--lv1);
}
.mc.lv-p2 {
  border-left-color: var(--lv2);
}
.mc.lv-p3 {
  border-left-color: var(--lv3);
}
.mc:hover {
  border-color: var(--bd-strong);
}

.mc__hd {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s2);
}
.mc__hd h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--t1);
  text-transform: none;
  letter-spacing: -0.01em;
}
.mc__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: var(--s3);
}
.mc__inds {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: var(--s3);
}
.mc__lb {
  color: var(--t3);
  font-size: 12.5px;
}
.ind-chip {
  padding: 1px 7px;
  border: 1px solid var(--pri-line);
  border-radius: var(--r-sm);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 12.5px;
  line-height: 18px;
  white-space: nowrap;
}
.mc__cond {
  flex: 1;
  margin: var(--s3) 0 0;
  padding: 8px 10px;
  background: var(--panel-sunken);
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-md);
  color: var(--t2);
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.mc__ft {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-top: var(--s3);
  padding-top: var(--s3);
  border-top: 1px solid var(--bd-soft);
}
.mc__st {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--t2);
  font-size: 12.5px;
}
.mc__st b {
  color: var(--t1);
}
.mc__act {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}
</style>
