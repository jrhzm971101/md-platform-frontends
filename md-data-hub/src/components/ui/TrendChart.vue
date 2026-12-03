<script setup lang="ts">
/*
 * 折线图（纯 SVG，不引图表库）。
 *
 * 为什么自己画：全站只有「多序列走势」和「单序列基线对比」两种图，
 * 引 ECharts / Chart.js 会带来 200KB+ 的体积和一整套主题覆盖成本，
 * 而这两种图用 60 行 SVG 就能画准，还能直接吃 CSS 变量。
 *
 * 两个刻意的取舍：
 *   - viewBox 固定 720×220 并按容器等比缩放。不做响应式重算 ——
 *     重算需要 ResizeObserver，窗口拖拽时会每秒重排几十次。
 *   - 只在最后一点画实心圆。中间点不画，否则序列一多就成了一条珠链。
 */
import { computed } from 'vue';

export interface TrendSeries {
  key: string;
  label: string;
  unit: string;
}

const props = withDefaults(
  defineProps<{
    series: TrendSeries[];
    points: Array<{ date: string; values: Record<string, number> }>;
    /** 基线值，画一条虚线参考线（如阈值、上周均值）。 */
    baseline?: number;
    baselineLabel?: string;
    /** 图表高度，用于不同场景（卡片内 / 页面主图）。 */
    height?: number;
  }>(),
  { height: 220 },
);

const W = 720;
const PAD = { left: 46, right: 14, top: 14, bottom: 26 };

const SERIES_COLORS = ['var(--pri)', 'var(--blu)', 'var(--grn)', 'var(--amb)', 'var(--lv1)'];

const plot = computed(() => ({
  x0: PAD.left,
  x1: W - PAD.right,
  y0: PAD.top,
  y1: props.height - PAD.bottom,
}));

const bounds = computed(() => {
  const all = props.points.flatMap((point) => props.series.map((item) => point.values[item.key] ?? 0));
  if (props.baseline !== undefined) all.push(props.baseline);
  const min = Math.min(...all);
  const max = Math.max(...all);
  // 上下各留 12% 余量，否则峰值会贴在顶边上，看不出「还在涨」。
  const span = max - min || Math.abs(max) || 1;
  return { min: min - span * 0.12, max: max + span * 0.12 };
});

function toX(index: number): number {
  const count = props.points.length;
  if (count <= 1) return plot.value.x0;
  return plot.value.x0 + ((plot.value.x1 - plot.value.x0) * index) / (count - 1);
}

function toY(value: number): number {
  const { min, max } = bounds.value;
  const ratio = (value - min) / (max - min || 1);
  return plot.value.y1 - ratio * (plot.value.y1 - plot.value.y0);
}

const paths = computed(() =>
  props.series.map((item, index) => {
    const d = props.points
      .map((point, pointIndex) => {
        const x = toX(pointIndex).toFixed(1);
        const y = toY(point.values[item.key] ?? 0).toFixed(1);
        return `${pointIndex === 0 ? 'M' : 'L'}${x} ${y}`;
      })
      .join(' ');
    const last = props.points[props.points.length - 1];
    return {
      key: item.key,
      d,
      color: SERIES_COLORS[index % SERIES_COLORS.length],
      last: last
        ? { x: toX(props.points.length - 1), y: toY(last.values[item.key] ?? 0) }
        : null,
    };
  }),
);

/**
 * 末点圆点。
 *
 * 原来写成 <circle v-for="line in paths" v-if="line.last"> —— Vue 3 里 v-if 优先级
 * 高于 v-for，模板里的 line 取不到，圆点一个都画不出来（类型检查也会报 TS2339）。
 * 这里先把 last 非空的点过滤出来，模板只负责遍历，顺带把 null 收窄掉。
 */
const dots = computed(() =>
  paths.value.flatMap((line) =>
    line.last ? [{ key: line.key, x: line.last.x, y: line.last.y, color: line.color }] : [],
  ),
);

const gridLines = computed(() => {
  const { min, max } = bounds.value;
  return Array.from({ length: 4 }, (_, index) => {
    const value = min + ((max - min) * index) / 3;
    return { value, y: toY(value) };
  });
});

/** X 轴标签最多 7 个，多的隔一个显示，避免日期叠在一起。 */
const xLabels = computed(() => {
  const step = Math.ceil(props.points.length / 7);
  return props.points
    .map((point, index) => ({ index, date: point.date }))
    .filter((item) => item.index % step === 0);
});

/**
 * 小数位数按「这组数据的量级」自适应，而不是按单个值。
 *
 * 固定一位小数会把 PSI 这种 0.09~0.15 的序列全压成 0.1，
 * 走势被抹平；用单个值判断则会出现同一根轴上 0.1 和 0.12 混排。
 */
const decimals = computed(() => {
  const span = Math.abs(bounds.value.max);
  if (span < 10) return 2;
  if (span < 1000) return 1;
  return 0;
});

const fmt = (value: number) =>
  decimals.value === 0
    ? value.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : value.toFixed(decimals.value);

const lastValues = computed(() =>
  props.series.map((item, index) => {
    const last = props.points[props.points.length - 1];
    return {
      key: item.key,
      label: item.label,
      unit: item.unit,
      color: SERIES_COLORS[index % SERIES_COLORS.length],
      value: last ? (last.values[item.key] ?? 0) : 0,
    };
  }),
);
</script>

<template>
  <div class="tc">
    <div class="tc__legend">
      <span v-for="item in lastValues" :key="item.key" class="lg">
        <i class="lg__dot" :style="{ background: item.color }" />
        {{ item.label }}
        <b>{{ fmt(item.value) }}{{ item.unit }}</b>
      </span>
    </div>

    <svg :viewBox="`0 0 ${W} ${height}`" class="tc__svg" role="img" :aria-label="`走势图：${series.map((s) => s.label).join('、')}`">
      <!-- 网格与 Y 轴刻度 -->
      <g class="grid">
        <template v-for="line in gridLines" :key="line.value">
          <line :x1="plot.x0" :x2="plot.x1" :y1="line.y" :y2="line.y" />
          <text :x="plot.x0 - 8" :y="line.y + 3.5" text-anchor="end">{{ fmt(line.value) }}</text>
        </template>
      </g>

      <!-- 基线参考线 -->
      <g v-if="baseline !== undefined" class="base">
        <line :x1="plot.x0" :x2="plot.x1" :y1="toY(baseline)" :y2="toY(baseline)" />
        <text :x="plot.x1" :y="toY(baseline) - 5" text-anchor="end">
          {{ baselineLabel ?? '基线' }} {{ fmt(baseline) }}
        </text>
      </g>

      <!-- 序列 -->
      <path v-for="line in paths" :key="line.key" :d="line.d" class="line" :style="{ stroke: line.color }" />
      <circle
        v-for="dot in dots"
        :key="`${dot.key}-dot`"
        :cx="dot.x"
        :cy="dot.y"
        r="3.5"
        :style="{ fill: dot.color }"
      />

      <!-- X 轴 -->
      <g class="axis">
        <text
          v-for="item in xLabels"
          :key="item.index"
          :x="toX(item.index)"
          :y="height - 8"
          text-anchor="middle"
        >
          {{ item.date.slice(5) }}
        </text>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.tc {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
}
.tc__legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s4);
}
.lg {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--t2);
  font-size: 12.5px;
}
.lg__dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
}
.lg b {
  color: var(--t1);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.tc__svg {
  width: 100%;
  height: auto;
  overflow: visible;
}
.grid line {
  stroke: var(--bd-soft);
  stroke-width: 1;
}
.grid text,
.axis text {
  fill: var(--t3);
  font-size: 11px;
  font-family: var(--mono);
}
.base line {
  stroke: var(--bd-strong);
  stroke-width: 1;
  stroke-dasharray: 4 4;
}
.base text {
  fill: var(--t3);
  font-size: 11px;
}
.line {
  fill: none;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
