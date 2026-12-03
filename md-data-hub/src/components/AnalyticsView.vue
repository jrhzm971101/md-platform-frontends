<script setup lang="ts">
/*
 * 数据中心通用视图。
 *
 * 三个数据中心（运营 / 风控 / 模型）的结构完全一致：指标卡 → 走势 → 构成 → 结论，
 * 差异只在 domain 与文案。抽成一个组件、三个页面各自只传 domain ——
 * 复制三份的话，改一次图表高度要改三处，迟早出现「运营页已改、模型页没改」。
 *
 * 图表用自己的 TrendChart（纯 SVG），不引图表库：全站只有这一种图，
 * 引 ECharts 会带来 200KB+ 体积和一整套主题覆盖成本。
 */
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import { fetchAnalytics, type AnalyticsDomain } from '@/api/analytics';
import { queryKeys } from '@/lib/queryKeys';
import { formatCount } from '@/lib/format';
import PageHeader from '@/components/ui/PageHeader.vue';
import PaneCard from '@/components/ui/PaneCard.vue';
import MetricCard from '@/components/ui/MetricCard.vue';
import TrendChart from '@/components/ui/TrendChart.vue';
import BarList from '@/components/ui/BarList.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import type { BadgeVariant, DotTone } from '@/components/ui/types';

const props = defineProps<{ domain: AnalyticsDomain }>();
const router = useRouter();

const { data, isLoading, error } = useQuery({
  queryKey: computed(() => queryKeys.analytics(props.domain)),
  queryFn: () => fetchAnalytics(props.domain),
});

/** tone 是数据的「结论倾向」，不是级别色：这里只映射到现有的徽标 / 状态点色板。 */
const TONE_BADGE: Record<DotTone, BadgeVariant> = {
  ok: 'ok',
  run: 'warn',
  err: 'err',
  wait: 'neutral',
};

const trendPoints = computed(() => data.value?.trend ?? []);
</script>

<template>
  <PageHeader
    :title="data?.title ?? '数据中心'"
    :subtitle="data?.subtitle ?? '正在读取数据口径…'"
  >
    <template #actions>
      <el-button :disabled="isLoading" @click="router.push('/reports/quick')">导出为报表</el-button>
    </template>
  </PageHeader>

  <div v-if="error" class="mb">
    <EmptyState title="数据中心暂时不可用" :hint="(error as Error).message" />
  </div>

  <template v-else-if="data">
    <div class="grid-metrics mb">
      <MetricCard
        v-for="item in data.metrics"
        :key="item.key"
        :label="item.label"
        :value="item.value"
        :unit="item.unit"
        :badge="{ text: item.delta, variant: TONE_BADGE[item.deltaTone] }"
        :footer="item.footnote"
      />
    </div>

    <div class="split">
      <div class="stack">
        <PaneCard title="近 14 天走势" right="同口径日粒度">
          <TrendChart
            v-if="trendPoints.length"
            :series="data.series"
            :points="trendPoints"
            :height="260"
          />
          <div v-else class="loading">暂无走势数据</div>
        </PaneCard>

        <PaneCard :title="data.breakdownTitle" :right="`共 ${data.breakdown.length} 项`">
          <BarList :rows="data.breakdown" :format-value="(v: number) => formatCount(v)" />
        </PaneCard>
      </div>

      <div class="stack">
        <PaneCard title="本期结论" :right="`${data.insights.length} 条`">
          <ul class="ins">
            <li v-for="item in data.insights" :key="item.title" class="ins__row">
              <div class="ins__head">
                <StatusDot :tone="item.tone" />
                <span class="strong">{{ item.title }}</span>
              </div>
              <p class="ins__body">{{ item.detail }}</p>
            </li>
          </ul>
        </PaneCard>

        <div class="note">
          数据为 <b>T+1 口径</b>，当日数据在次日 06:00 前完成落表。
          与「核心指标监控」的实时值存在天然时差，两者不一致时以监控页为准。
        </div>
      </div>
    </div>
  </template>

  <div v-else class="loading">加载中…</div>
</template>

<style scoped>
.ins {
  margin: 0;
  padding: 0;
  list-style: none;
}
/* 结论之间用间距而不是分隔线：一段结论本身就带标题 + 说明两行，
   再加线会让侧栏看起来像被切碎的表格。 */
.ins__row + .ins__row {
  margin-top: var(--s4);
  padding-top: var(--s4);
  border-top: 1px solid var(--bd-soft);
}
.ins__head {
  display: flex;
  align-items: center;
  gap: var(--s2);
  line-height: 1.5;
}
.ins__body {
  margin: 5px 0 0 15px;
  color: var(--t2);
  font-size: 13.5px;
  line-height: 1.7;
}
</style>
