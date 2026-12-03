<script setup lang="ts">
/*
 * 卡片墙用卡：标题 + 描述 + 徽标 + 标签 + 页脚。
 *
 * hover 只改描边色、不做位移与投影：卡片墙里一屏可能有 20 张卡，
 * 位移会让整片一起「晃」，反而看不出鼠标停在哪一张。
 */
withDefaults(defineProps<{ title: string; description?: string; clickable?: boolean }>(), {
  clickable: false,
});
</script>

<template>
  <article class="card" :class="{ clickable }">
    <header class="card__hd">
      <h3 class="card__ttl">{{ title }}</h3>
      <slot name="badge" />
    </header>
    <p v-if="description" class="card__desc">{{ description }}</p>
    <div v-if="$slots.tags" class="card__tags"><slot name="tags" /></div>
    <div v-if="$slots.footer" class="card__ft"><slot name="footer" /></div>
  </article>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  padding: var(--s5);
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  transition: border-color var(--dur) var(--ease);
}
.card.clickable {
  cursor: pointer;
}
.card.clickable:hover {
  border-color: var(--pri-line);
}
.card__hd {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s2);
}
.card__ttl {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.45;
  letter-spacing: -0.01em;
  color: var(--t1);
}
.card__desc {
  flex: 1;
  margin: 8px 0 0;
  color: var(--t2);
  font-size: 13px;
  line-height: 1.6;
}
.card__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: var(--s3);
}
.card__ft {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-top: var(--s3);
  padding-top: var(--s3);
  border-top: 1px solid var(--bd-soft);
  color: var(--t3);
  font-size: 12.5px;
}
</style>
