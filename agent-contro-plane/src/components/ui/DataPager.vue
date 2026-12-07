<script setup lang="ts">
withDefaults(defineProps<{
  page: number;
  pageSize: number;
  total: number;
  disabled?: boolean;
}>(), {
  disabled: false,
});

const emit = defineEmits<{
  'update:page': [value: number];
  'update:pageSize': [value: number];
}>();
</script>

<template>
  <div class="pager-wrap">
    <el-pagination
      background
      :current-page="page"
      :page-size="pageSize"
      :page-sizes="[10, 20, 50]"
      :total="total"
      :disabled="disabled"
      layout="total, sizes, prev, pager, next, jumper"
      @update:current-page="emit('update:page', $event)"
      @update:page-size="(value: number) => { emit('update:pageSize', value); emit('update:page', 1); }"
    />
  </div>
</template>

<style scoped>
.pager-wrap {
  display: flex;
  justify-content: flex-end;
  padding: 14px 16px 2px;
  min-height: 48px;
}
@media (max-width: 680px) {
  .pager-wrap {
    justify-content: flex-start;
    overflow-x: auto;
  }
}
</style>
