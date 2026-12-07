<script setup lang="ts">
withDefaults(defineProps<{
  items: Array<{
    key: string;
    label: string;
    count?: number | string;
    tone?: 'ok' | 'run' | 'err' | 'wait';
  }>;
  modelValue: string;
  label?: string;
}>(), { label: '筛选' });

defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <label class="filter-select">
    <span class="filter-select__label">{{ label }}</span>
    <el-select
      :model-value="modelValue"
      :aria-label="label"
      @update:model-value="$emit('update:modelValue', $event)"
    >
      <el-option
        v-for="item in items"
        :key="item.key"
        :label="item.label"
        :value="item.key"
      >
        <span class="option">
          <span class="option__main">
            <span v-if="item.tone" class="cdot" :class="item.tone" aria-hidden="true" />
            <span>{{ item.label }}</span>
          </span>
          <span v-if="item.count !== undefined" class="option__count">{{ item.count }}</span>
        </span>
      </el-option>
    </el-select>
  </label>
</template>

<style scoped>
.filter-select {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 200px;
  min-width: 0;
}
.filter-select__label {
  color: var(--t2);
  font-size: 12px;
  font-weight: 550;
  line-height: 1.4;
}
.filter-select :deep(.el-select) {
  width: 100%;
}
.option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s2);
}
.option__main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.option__count {
  color: var(--t3);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}
.cdot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: 0 0 auto;
}
.cdot.ok {
  background: var(--dot-ok);
}
.cdot.run {
  background: var(--dot-run);
}
.cdot.err {
  background: var(--dot-err);
}
.cdot.wait {
  background: var(--dot-wait);
}
@media (max-width: 900px) {
  .filter-select {
    flex: 1 1 100%;
    width: 100%;
  }
}
</style>
