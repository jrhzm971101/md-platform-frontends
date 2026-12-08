<script setup lang="ts">
import { QuestionFilled } from '@element-plus/icons-vue';

const props = withDefaults(
  defineProps<{
    content: string;
    label?: string;
  }>(),
  {
    label: '字段说明',
  },
);
</script>

<template>
  <el-tooltip
    :content="props.content"
    placement="top"
    :show-after="150"
    :hide-after="0"
    popper-class="field-help-popper"
  >
    <button
      type="button"
      class="field-help"
      :aria-label="`${props.label}：${props.content}`"
      @click.stop.prevent
    >
      <el-icon aria-hidden="true"><QuestionFilled /></el-icon>
    </button>
  </el-tooltip>
</template>

<style scoped>
.field-help {
  display: inline-flex;
  flex: 0 0 24px;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  margin-left: var(--s2);
  color: var(--t3);
  vertical-align: middle;
  cursor: help;
  background: transparent;
  border: 0;
  border-radius: 50%;
  transition: color var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.field-help:hover,
.field-help:focus-visible {
  color: var(--pri-ink);
  background: var(--pri-soft);
}
.field-help:focus-visible {
  outline: 2px solid var(--pri-line);
  outline-offset: 1px;
}
.field-help :deep(.el-icon) {
  font-size: 15px;
}

:global(.field-help-popper) {
  max-width: 320px;
  line-height: 1.55;
}
</style>
