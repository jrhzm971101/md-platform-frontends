<script setup lang="ts">
/*
 * 面板卡：比 TableCard 轻一档，用于「一块说明 / 一组清单」这类没有表头的内容。
 * 标题右侧可以放一个计数或单位，避免正文里再解释一遍。
 */
withDefaults(
  defineProps<{ title: string; right?: string; /** 内容区去掉内边距，便于自己铺满 */ flush?: boolean }>(),
  { flush: false },
);
</script>

<template>
  <section class="pc">
    <header class="pc__hd">
      <h2>{{ title }}</h2>
      <span v-if="right" class="pc__right">{{ right }}</span>
    </header>
    <div class="pc__bd" :class="{ flush }"><slot /></div>
  </section>
</template>

<style scoped>
.pc {
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  overflow: hidden;
}
.pc__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
  min-height: 52px;
  padding: 0 var(--s5);
  border-bottom: 1px solid var(--bd);
}
.pc__hd h2 {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.pc__right {
  margin-left: auto;
  color: var(--t3);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
.pc__bd {
  padding: var(--s5);
}
.pc__bd.flush {
  padding: 0;
}
</style>
