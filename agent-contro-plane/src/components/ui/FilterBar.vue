<script setup lang="ts">
import { computed, useSlots } from 'vue';

const props = defineProps<{
  result?: { count: number; total?: number; noun?: string };
}>();

const slots = useSlots();
const hasRow = computed(() => Boolean(slots.default || slots.actions || slots.chips || props.result));
const filtered = computed(
  () => props.result?.total !== undefined && props.result.total !== props.result.count,
);
</script>

<template>
  <section class="fbar">
    <div v-if="hasRow" class="fbar__row">
      <div class="fbar__fields">
        <div v-if="$slots.chips" class="fbar__chip-filter"><slot name="chips" /></div>
        <slot />
      </div>
      <div class="fbar__side">
        <span v-if="result" class="fbar__count">
          <template v-if="filtered">筛选出 <b>{{ result.count }}</b> / 共 {{ result.total }}</template>
          <template v-else>共 <b>{{ result.count }}</b></template>
          {{ result.noun ?? '条' }}
        </span>
        <slot name="actions" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.fbar {
  padding: var(--s5);
  margin-bottom: var(--s5);
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  box-shadow: var(--sh-card);
}
.fbar__chip-filter {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: var(--s3);
  min-width: 0;
}
.fbar__row {
  display: flex;
  align-items: flex-end;
  gap: var(--s3);
  flex-wrap: wrap;
}
.fbar__fields {
  display: flex;
  align-items: flex-end;
  gap: var(--s3);
  flex-wrap: wrap;
  flex: 1;
  min-width: 0;
}
.fbar__side {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-left: auto;
  min-height: var(--ctl-h);
}
.fbar__count {
  font-size: 13px;
  color: var(--t3);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.fbar__count b {
  color: var(--t1);
  font-weight: 600;
}

@media (max-width: 900px) {
  .fbar__fields > :deep(*) {
    flex: 1 1 160px;
  }
  .fbar__side {
    width: 100%;
    margin-left: 0;
    justify-content: space-between;
  }
}
</style>
