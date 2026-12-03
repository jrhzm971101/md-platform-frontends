<script setup lang="ts">
/* 空状态：标题 + 说明 + 一个出口动作。不要只给一句「暂无数据」。 */
withDefaults(
  defineProps<{
    title: string;
    hint?: string;
    /** 卡片式（默认）还是内嵌在表格里的紧凑式。 */
    inset?: boolean;
  }>(),
  { inset: false },
);
</script>

<template>
  <div class="es" :class="{ inset }">
    <div class="es__mark" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
        <ellipse cx="12" cy="6" rx="7.5" ry="3" />
        <path d="M4.5 6v11c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3V6" />
        <path d="M4.5 11.5c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3" />
      </svg>
    </div>
    <h2>{{ title }}</h2>
    <p v-if="hint" class="hint">{{ hint }}</p>
    <div v-if="$slots.action" class="es__act"><slot name="action" /></div>
  </div>
</template>

<style scoped>
.es {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: var(--s8) var(--s6);
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  text-align: center;
}
.es.inset {
  padding: var(--s7) var(--s4);
  border: none;
  border-radius: 0;
}
.es__mark {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  margin-bottom: var(--s3);
  border-radius: var(--r-lg);
  background: var(--pri-soft);
  color: var(--pri);
}
.es h2 {
  margin: 0 0 6px;
  font-size: 15px;
}
.es .hint {
  max-width: 52ch;
  margin: 0;
}
.es__act {
  margin-top: var(--s4);
}
</style>
