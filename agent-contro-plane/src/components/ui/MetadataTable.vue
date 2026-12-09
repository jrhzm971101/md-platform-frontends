<script setup lang="ts">
/**
 * 结构化元数据表。
 *
 * 适合“字段 -> 值 -> 说明”这类详情数据；单纯 1-2 项欢迎语式信息仍用正文，
 * 多字段运行配置、会话状态和存储指标统一用本组件，避免在页面里堆叠 definition list。
 */
import AppBadge from './AppBadge.vue';
import type { KVItem } from './types';

withDefaults(defineProps<{
  items: KVItem[];
  labelWidth?: string;
}>(), {
  labelWidth: '160px',
});
</script>

<template>
  <el-table :data="items" size="small" class="metadata-table">
    <el-table-column prop="label" label="字段" :width="labelWidth" />
    <el-table-column label="值" min-width="220">
      <template #default="{ row }">
        <AppBadge v-if="row.badge" :variant="row.badge.variant">
          {{ row.badge.text }}
        </AppBadge>
        <router-link v-else-if="row.to" class="lk" :to="row.to">
          <span :class="{ mono: row.mono }">{{ row.value }}</span>
        </router-link>
        <span v-else :class="{ mono: row.mono }">{{ row.value }}</span>
      </template>
    </el-table-column>
    <el-table-column label="说明" min-width="260">
      <template #default="{ row }">
        <span v-if="row.note">{{ row.note }}</span>
        <span v-else class="hint">—</span>
      </template>
    </el-table-column>
  </el-table>
</template>

<style scoped>
.metadata-table {
  width: 100%;
}
.metadata-table :deep(.el-table__header th) {
  height: 38px;
  padding: 0;
  color: var(--t3);
  background: var(--panel-soft);
  font-size: 12px;
  font-weight: 500;
}
.metadata-table :deep(.el-table__cell) {
  padding: 10px 0;
}
.metadata-table :deep(.el-table__row:last-child td) {
  border-bottom: 0;
}
.metadata-table :deep(.cell) {
  line-height: 1.6;
  overflow-wrap: anywhere;
}
</style>
