<script setup lang="ts">
/*
 * 横向占比条列表。
 *
 * 占比条的价值在于「一眼看出主力项」，所以条的底色用同一档浅灰、
 * 只有颜色语义（tone）变，避免每行一个颜色把注意力分散到配色上。
 */
import StatusDot from './StatusDot.vue';
import type { DotTone } from './types';

const props = defineProps<{
  rows: Array<{ name: string; value: number; share: number; note?: string; tone?: DotTone }>;
  /** 数值列的格式化函数，由调用方决定口径（万元 / 人 / 次）。 */
  formatValue?: (value: number) => string;
}>();

const fmt = (value: number) => (props.formatValue ? props.formatValue(value) : value.toLocaleString('en-US'));
</script>

<template>
  <ul class="bl">
    <li v-for="row in rows" :key="row.name" class="bl__row">
      <div class="bl__top">
        <span class="bl__name">
          <StatusDot v-if="row.tone" :tone="row.tone" />
          {{ row.name }}
        </span>
        <span class="bl__val">{{ fmt(row.value) }}</span>
        <span class="bl__share">{{ (row.share * 100).toFixed(1) }}%</span>
      </div>
      <div class="bl__track">
        <i :style="{ width: `${Math.min(100, row.share * 100).toFixed(1)}%` }" :class="row.tone ?? 'ok'" />
      </div>
      <p v-if="row.note" class="bl__note">{{ row.note }}</p>
    </li>
  </ul>
</template>

<style scoped>
.bl {
  margin: 0;
  padding: 0;
  list-style: none;
}
.bl__row + .bl__row {
  margin-top: var(--s4);
}
.bl__top {
  display: flex;
  align-items: baseline;
  gap: var(--s2);
  margin-bottom: 5px;
}
.bl__name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  font-size: 13.5px;
  color: var(--t1);
}
.bl__val {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--t1);
  font-variant-numeric: tabular-nums;
}
.bl__share {
  width: 46px;
  text-align: right;
  color: var(--t3);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
.bl__track {
  height: 6px;
  background: var(--panel-sunken);
  border-radius: 3px;
  overflow: hidden;
}
.bl__track i {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--pri);
  transition: width var(--dur) var(--ease);
}
.bl__track i.ok {
  background: var(--pri);
}
.bl__track i.err {
  background: var(--red);
}
.bl__track i.run {
  background: var(--amb);
}
.bl__track i.wait {
  background: var(--bd-strong);
}
.bl__note {
  margin: 5px 0 0;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.55;
}
</style>
