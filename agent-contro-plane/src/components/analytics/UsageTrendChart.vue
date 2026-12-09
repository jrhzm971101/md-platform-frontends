<script setup lang="ts">
import { computed } from 'vue';
import type { AnalyticsSeriesPoint } from '@/api/analytics';
import { formatDateTime, formatTokens } from '@/lib/format';

interface SeriesSpec {
  key: 'requests' | 'totalTokens' | 'errors';
  label: string;
  color: string;
}

const props = defineProps<{
  rows: AnalyticsSeriesPoint[];
  series: SeriesSpec[];
  title: string;
}>();

const WIDTH = 820;
const HEIGHT = 220;
const PAD_X = 28;
const PAD_TOP = 22;
const PAD_BOTTOM = 34;

const maxValue = computed(() =>
  Math.max(1, ...props.rows.flatMap((row) => props.series.map((item) => row[item.key]))),
);

const points = computed(() =>
  props.series.map((series) => ({
    ...series,
    points: props.rows.map((row, index) => {
      const x = props.rows.length <= 1
        ? PAD_X
        : PAD_X + index * ((WIDTH - PAD_X * 2) / (props.rows.length - 1));
      const y = HEIGHT - PAD_BOTTOM
        - (Number(row[series.key] || 0) / maxValue.value) * (HEIGHT - PAD_TOP - PAD_BOTTOM);
      return { x, y, value: Number(row[series.key] || 0), atMs: row.bucketStartMs };
    }),
  })),
);

const labels = computed(() => {
  if (props.rows.length === 0) return [];
  const indexes = [...new Set([0, Math.floor((props.rows.length - 1) / 2), props.rows.length - 1])];
  return indexes.map((index) => ({
    x: props.rows.length <= 1
      ? PAD_X
      : PAD_X + index * ((WIDTH - PAD_X * 2) / (props.rows.length - 1)),
    text: formatDateTime(new Date(props.rows[index].bucketStartMs).toISOString()),
  }));
});

function display(value: number): string {
  return formatTokens(value);
}
</script>

<template>
  <section class="chart-card">
    <header>
      <div>
        <h3>{{ title }}</h3>
        <span>{{ rows.length }} 个时间点</span>
      </div>
      <div class="legend">
        <span v-for="item in series" :key="item.key">
          <i :style="{ background: item.color }" />{{ item.label }}
        </span>
      </div>
    </header>

    <div v-if="rows.length === 0" class="empty">当前时间范围内没有调用数据</div>
    <svg v-else :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" :aria-label="title">
      <line
        v-for="tick in 4"
        :key="tick"
        :x1="PAD_X"
        :x2="WIDTH - PAD_X"
        :y1="PAD_TOP + (tick - 1) * ((HEIGHT - PAD_TOP - PAD_BOTTOM) / 3)"
        :y2="PAD_TOP + (tick - 1) * ((HEIGHT - PAD_TOP - PAD_BOTTOM) / 3)"
        class="grid"
      />
      <g v-for="line in points" :key="line.key">
        <polyline
          :points="line.points.map((point) => `${point.x},${point.y}`).join(' ')"
          fill="none"
          :stroke="line.color"
          stroke-width="2.5"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
        <circle
          v-for="(point, index) in line.points"
          :key="index"
          :cx="point.x"
          :cy="point.y"
          r="3"
          :fill="line.color"
        >
          <title>{{ formatDateTime(new Date(point.atMs).toISOString()) }} · {{ display(point.value) }}</title>
        </circle>
      </g>
      <text
        v-for="label in labels"
        :key="label.x"
        :x="label.x"
        :y="HEIGHT - 10"
        text-anchor="middle"
        class="axis"
      >{{ label.text }}</text>
    </svg>
  </section>
</template>

<style scoped>
.chart-card {
  padding: 18px 20px 12px;
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  box-shadow: var(--sh-card);
}

header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 8px;
}

h3 {
  margin: 0;
  font-size: 14px;
}

header span {
  color: var(--t3);
  font-size: 12px;
}

.legend {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
  color: var(--t2);
  font-size: 12px;
}

.legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.legend i {
  width: 14px;
  height: 3px;
  border-radius: 999px;
}

svg {
  display: block;
  width: 100%;
  height: 220px;
  overflow: visible;
}

.grid {
  stroke: var(--bd);
  stroke-width: 1;
  stroke-dasharray: 4 5;
}

.axis {
  fill: var(--t3);
  font-size: 10px;
  font-family: var(--mono);
}

.empty {
  display: grid;
  place-items: center;
  min-height: 180px;
  color: var(--t3);
  font-size: 13px;
}
</style>
