<script setup lang="ts">
import { computed } from 'vue';
import type { AnalyticsSeriesPoint } from '@/api/analytics';
import { formatDateTime } from '@/lib/format';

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
const PAD_LEFT = 64;
const PAD_RIGHT = 24;
const PAD_TOP = 20;
const PAD_BOTTOM = 34;
const Y_TICK_COUNT = 5;
const PLOT_WIDTH = WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_HEIGHT = HEIGHT - PAD_TOP - PAD_BOTTOM;

/** 请求 / 失败数按整数轴，Token 轴用 1 / 2 / 5 档收敛，避免刻度出现 3.75 次请求。 */
function isTokenKey(key: SeriesSpec['key']): boolean {
  return key === 'totalTokens';
}

function niceCeiling(value: number): number {
  if (value <= 0) return 4;
  const exponent = 10 ** Math.floor(Math.log10(value));
  const fraction = value / exponent;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return Math.max(4, niceFraction * exponent);
}

const axisKey = computed<SeriesSpec['key']>(() => props.series[0]?.key ?? 'requests');

const maxValue = computed(() => {
  const raw = Math.max(1, ...props.rows.flatMap((row) => props.series.map((item) => row[item.key])));
  if (isTokenKey(axisKey.value)) return niceCeiling(raw);
  const intervals = Y_TICK_COUNT - 1;
  return Math.max(intervals, Math.ceil(raw / intervals) * intervals);
});

const yTicks = computed(() =>
  Array.from({ length: Y_TICK_COUNT }, (_, index) => {
    const value = maxValue.value * (Y_TICK_COUNT - 1 - index) / (Y_TICK_COUNT - 1);
    return {
      value,
      y: PAD_TOP + index * (PLOT_HEIGHT / (Y_TICK_COUNT - 1)),
      label: axisText(value, axisKey.value),
    };
  }),
);

const points = computed(() =>
  props.series.map((series) => ({
    ...series,
    points: props.rows.map((row, index) => {
      const x = props.rows.length <= 1
        ? PAD_LEFT
        : PAD_LEFT + index * (PLOT_WIDTH / (props.rows.length - 1));
      const y = HEIGHT - PAD_BOTTOM
        - (Number(row[series.key] || 0) / maxValue.value) * PLOT_HEIGHT;
      return { x, y, value: Number(row[series.key] || 0), atMs: row.bucketStartMs };
    }),
  })),
);

const labels = computed(() => {
  if (props.rows.length === 0) return [];
  const indexes = [...new Set([0, Math.floor((props.rows.length - 1) / 2), props.rows.length - 1])];
  return indexes.map((index) => ({
    x: props.rows.length <= 1
      ? PAD_LEFT
      : PAD_LEFT + index * (PLOT_WIDTH / (props.rows.length - 1)),
    text: formatDateTime(new Date(props.rows[index].bucketStartMs).toISOString()),
  }));
});

function axisText(value: number, key: SeriesSpec['key']): string {
  if (!isTokenKey(key)) {
    return Math.round(value).toLocaleString('en-US');
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(value % 1_000 === 0 ? 0 : 1)}k`;
  }
  return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

function display(value: number, key: SeriesSpec['key']): string {
  return isTokenKey(key) ? axisText(value, key) : Math.round(value).toLocaleString('en-US');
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
        v-for="tick in yTicks"
        :key="`grid-${tick.y}`"
        :x1="PAD_LEFT"
        :x2="WIDTH - PAD_RIGHT"
        :y1="tick.y"
        :y2="tick.y"
        class="grid"
      />
      <text
        v-for="tick in yTicks"
        :key="`y-${tick.y}`"
        :x="PAD_LEFT - 10"
        :y="tick.y + 3.5"
        text-anchor="end"
        class="axis"
      >{{ tick.label }}</text>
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
          <title>{{ formatDateTime(new Date(point.atMs).toISOString()) }} · {{ display(point.value, line.key) }}</title>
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
