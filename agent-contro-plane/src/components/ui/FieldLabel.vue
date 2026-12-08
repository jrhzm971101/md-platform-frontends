<script setup lang="ts">
import FieldHelp from './FieldHelp.vue';

defineProps<{
  label: string;
  help?: string;
}>();
</script>

<template>
  <span class="field-label">
    <span>{{ label }}</span>
    <FieldHelp v-if="help" :label="label" :content="help" />
  </span>
</template>

<style scoped>
.field-label {
  display: inline-flex;
  align-items: center;
  min-width: 0;
}
</style>
