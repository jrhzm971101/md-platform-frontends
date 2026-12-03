<script setup lang="ts">
/* 页面标题区：大标题 + 一句口径说明 + 右侧动作。 */
defineProps<{ title: string; subtitle?: string }>();
</script>

<template>
  <header class="hd">
    <div class="hd__main">
      <h1>{{ title }}</h1>
      <p v-if="subtitle" class="hd__sub">{{ subtitle }}</p>
      <slot name="meta" />
    </div>
    <div v-if="$slots.actions" class="hd__act"><slot name="actions" /></div>
  </header>
</template>

<style scoped>
.hd {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s6);
  margin-bottom: var(--s5);
}
.hd__main {
  min-width: 0;
}
.hd__sub {
  max-width: 76ch;
  margin: 0;
  color: var(--t2);
  font-size: 14px;
  line-height: 1.65;
}
.hd__act {
  display: flex;
  align-items: center;
  gap: var(--s2);
  flex: 0 0 auto;
  padding-top: 3px;
}
</style>
