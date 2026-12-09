<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    tags: string[];
    limit?: number;
  }>(),
  { limit: 2 },
);

const visibleTags = computed(() => props.tags.slice(0, props.limit));
const hiddenTags = computed(() => props.tags.slice(props.limit));
</script>

<template>
  <span v-for="tag in visibleTags" :key="tag" class="tag-chip">{{ tag }}</span>
  <span
    v-if="hiddenTags.length"
    class="tag-chip"
    :title="hiddenTags.join('、')"
  >
    +{{ hiddenTags.length }}
  </span>
</template>
