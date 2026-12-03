<script setup lang="ts">
/*
 * 告警级别徽标：P0→P3 四档固定配色。
 *
 * 单独做成组件而不是复用 AppBadge + 传色值，是因为级别色是这套界面里
 * 唯一的「语义色族」：P0 红、P1 橙、P2 黄、P3 紫，必须全局一致。
 * 一旦让页面自己挑 variant，就会出现同一个 P1 在告警页是橙色、
 * 在监控页是黄色的问题，用户会以为是两个不同的级别。
 */
import type { AlertLevel } from '@/api/types';

defineProps<{ level: AlertLevel; /** 只显示 P0 而不显示说明文字 */ compact?: boolean }>();

const LEVEL_NOTE: Record<AlertLevel, string> = {
  P0: '阻断',
  P1: '严重',
  P2: '警告',
  P3: '提示',
};
</script>

<template>
  <span class="lv" :class="level.toLowerCase()">
    {{ level }}<template v-if="!compact"> · {{ LEVEL_NOTE[level] }}</template>
  </span>
</template>

<style scoped>
.lv {
  display: inline-block;
  padding: 1px 9px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.p0 {
  background: var(--lv0-bg);
  border-color: var(--lv0-line);
  color: var(--lv0);
}
.p1 {
  background: var(--lv1-bg);
  border-color: var(--lv1-line);
  color: var(--lv1);
}
.p2 {
  background: var(--lv2-bg);
  border-color: var(--lv2-line);
  color: var(--lv2);
}
.p3 {
  background: var(--lv3-bg);
  border-color: var(--lv3-line);
  color: var(--lv3);
}
</style>
