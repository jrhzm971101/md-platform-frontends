<script setup lang="ts">
/*
 * 分段选择 chips：用于「全部 / 某个维度」这种三元以内的切换。
 * 当前项用浅紫底 + 深紫字，不用实心主色 —— 它只是筛选器，不是主操作。
 */
export interface ChipItem {
  key: string;
  label: string;
  count?: number;
}

defineProps<{ items: ChipItem[]; modelValue: string }>();
defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <div class="chips">
    <button
      v-for="item in items"
      :key="item.key"
      type="button"
      class="chip"
      :class="{ on: item.key === modelValue }"
      @click="$emit('update:modelValue', item.key)"
    >
      {{ item.label }}
      <span v-if="item.count !== undefined" class="chip__n">{{ item.count }}</span>
    </button>
  </div>
</template>

<style scoped>
.chips {
  display: flex;
  align-items: center;
  gap: var(--s1);
  flex-wrap: wrap;
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: var(--r-md);
  background: none;
  color: var(--t2);
  font-family: inherit;
  font-size: 13.5px;
  cursor: pointer;
  transition: background-color var(--dur) var(--ease), color var(--dur) var(--ease);
}
.chip:hover {
  background: var(--panel-tint);
  color: var(--t1);
}
.chip.on {
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-weight: 600;
}
.chip__n {
  padding: 0 5px;
  border-radius: var(--r-xs);
  background: var(--panel-tint);
  color: var(--t3);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
}
.chip.on .chip__n {
  background: var(--panel);
  color: var(--pri-ink);
}
</style>
