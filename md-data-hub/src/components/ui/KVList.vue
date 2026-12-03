<script setup lang="ts">
/* 键值清单：详情抽屉与卡片里最常用的一块。 */
import AppBadge from './AppBadge.vue';
import type { KVItem } from './types';

withDefaults(defineProps<{ items: KVItem[]; /** 标签固定宽度，多块清单摞在一起时上下对齐 */ labelWidth?: string }>(), {
  labelWidth: '84px',
});
</script>

<template>
  <dl class="kvs">
    <div v-for="item in items" :key="item.label" class="kvs__row">
      <dt :style="{ width: labelWidth }">{{ item.label }}</dt>
      <dd>
        <span v-if="item.mono" class="mono">{{ item.value }}</span>
        <template v-else>{{ item.value }}</template>
        <AppBadge v-if="item.badge" :variant="item.badge.variant">{{ item.badge.text }}</AppBadge>
      </dd>
    </div>
  </dl>
</template>

<style scoped>
.kvs {
  margin: 0;
}
.kvs__row {
  display: flex;
  gap: var(--s3);
  padding: 8px 0;
  border-bottom: 1px solid var(--bd-soft);
  font-size: 13.5px;
}
.kvs__row:last-child {
  border-bottom: none;
}
.kvs__row dt {
  flex: 0 0 auto;
  color: var(--t3);
}
.kvs__row dd {
  flex: 1;
  min-width: 0;
  margin: 0;
  color: var(--t2);
  display: flex;
  align-items: center;
  gap: var(--s2);
  flex-wrap: wrap;
}
</style>
