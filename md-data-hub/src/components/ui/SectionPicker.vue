<script setup lang="ts">
/*
 * 报表章节选择器。
 *
 * 「快速生成报表」和「报表模板配置」都要选章节，且都要展示顺序序号 ——
 * 复制两份的话，改了章节清单的展示方式就得改两处。
 *
 * 行整体可点而不是只点 checkbox：每个章节都带一句口径说明，用户要读文案再决定，
 * 让可点区域只有 15px 的方块会让这一页变得很难用。
 */
import { computed } from 'vue';
import { REPORT_SECTIONS } from '@/lib/reports';
import AppBadge from './AppBadge.vue';
import type { ReportSectionKey } from '@/api/types';

const model = defineModel<ReportSectionKey[]>({ required: true });
defineProps<{ /** 只读模式：看模板结构时不允许改动。 */ readonly?: boolean }>();

const isOn = (key: ReportSectionKey) => model.value.includes(key);

const orderOf = (key: ReportSectionKey) => {
  const index = model.value.indexOf(key);
  return index < 0 ? null : index + 1;
};

/**
 * 勾选后按 REPORT_SECTIONS 的固定顺序重排，而不是按点击顺序。
 * 渲染顺序由后端按章节定义走；前端若按点击顺序显示序号，
 * 用户看到的 1/2/3 会和最终文件里的顺序对不上。
 */
function toggle(key: ReportSectionKey) {
  const next = new Set(model.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  model.value = REPORT_SECTIONS.filter((item) => next.has(item.key)).map((item) => item.key);
}

const allOn = computed(() => model.value.length === REPORT_SECTIONS.length);

function toggleAll() {
  model.value = allOn.value ? [] : REPORT_SECTIONS.map((item) => item.key);
}
</script>

<template>
  <div class="secs">
    <button
      v-for="item in REPORT_SECTIONS"
      :key="item.key"
      type="button"
      class="sec"
      :class="{ on: isOn(item.key), ro: readonly }"
      role="checkbox"
      :aria-checked="isOn(item.key)"
      :disabled="readonly"
      @click="toggle(item.key)"
    >
      <span class="sec__box" :class="{ on: isOn(item.key) }">
        <svg v-if="isOn(item.key)" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 12.5l5.5 5.5L20 6.5" />
        </svg>
      </span>
      <span class="sec__body">
        <span class="sec__top">
          <b>{{ item.label }}</b>
          <AppBadge variant="off">{{ item.group }}</AppBadge>
        </span>
        <span class="sec__desc">{{ item.desc }}</span>
      </span>
      <span v-if="orderOf(item.key)" class="sec__ord">{{ orderOf(item.key) }}</span>
    </button>

    <button v-if="!readonly" type="button" class="sec__all" @click="toggleAll">
      {{ allOn ? '全部取消' : '全选章节' }}
    </button>
  </div>
</template>

<style scoped>
.secs {
  display: flex;
  flex-direction: column;
  gap: var(--s1);
}
.sec {
  display: flex;
  align-items: flex-start;
  gap: var(--s3);
  width: 100%;
  padding: 9px 10px;
  border: 1px solid transparent;
  border-radius: var(--r-md);
  background: none;
  text-align: left;
  font: inherit;
  color: var(--t2);
  cursor: pointer;
  transition: background-color var(--dur) var(--ease), border-color var(--dur) var(--ease);
}
.sec:hover {
  background: var(--panel-soft);
}
.sec.on {
  background: var(--pri-soft);
  border-color: var(--pri-line);
}
.sec.ro {
  cursor: default;
}
.sec.ro:hover {
  background: none;
}
.sec__box {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  margin-top: 2px;
  border: 1px solid var(--bd-strong);
  border-radius: var(--r-xs);
  background: var(--panel);
  color: #fff;
  transition: background-color var(--dur) var(--ease), border-color var(--dur) var(--ease);
}
.sec.on .sec__box {
  background: var(--pri);
  border-color: var(--pri);
}
.sec__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.sec__top {
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.sec.on .sec__top b {
  color: var(--pri-ink);
}
.sec__desc {
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.55;
}
/* 序号是「最终第几节」，不是勾选顺序 */
.sec__ord {
  flex: 0 0 auto;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: var(--r-sm);
  background: var(--pri);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.sec__all {
  align-self: flex-start;
  margin-top: var(--s2);
  padding: 0;
  border: none;
  background: none;
  color: var(--pri);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.sec__all:hover {
  color: var(--pri-hover);
}
</style>
