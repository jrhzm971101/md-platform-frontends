<script setup lang="ts">
/*
 * 筛选项容器：统一「标签在上、控件在下」的写法。
 * 标签用 12px 三级灰，比控件小两档，填表时眼睛先扫控件、再扫标签。
 */
withDefaults(defineProps<{ label?: string; width?: string }>(), { width: '180px' });
</script>

<template>
  <div class="ff" :style="{ width }">
    <label v-if="label" class="ff__lb">{{ label }}</label>
    <slot />
  </div>
</template>

<style scoped>
.ff {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.ff__lb {
  color: var(--t3);
  font-size: 12px;
  line-height: 1;
}
.ff > :deep(.el-input),
.ff > :deep(.el-select),
.ff > :deep(.el-date-editor) {
  width: 100%;
}
</style>
