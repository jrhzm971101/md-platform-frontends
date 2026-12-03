<script setup lang="ts">
/*
 * 全局搜索面板（⌘K / Ctrl+K）。
 *
 * 设计取舍：结果不做「点进去打开某条详情」，而是「跳到目标列表页并把关键字带过去」。
 * 因为指标 / 规则 / 告警的详情都是列表内的抽屉，深链到抽屉会逼着页面处理
 * 「数据还没加载完就打开抽屉」的竞态；带关键字跳列表既没有竞态，
 * 又让用户看到自己在整个结果集里的位置。
 */
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import { Search } from '@element-plus/icons-vue';
import { fetchIndicators } from '@/api/indicators';
import { fetchRules } from '@/api/rules';
import { fetchAlerts } from '@/api/alerts';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { allNavItems } from './nav';
import { usePerms } from './usePerms';

const open = defineModel<boolean>({ default: false });

const router = useRouter();
const { can } = usePerms();
const keyword = ref('');
const active = ref(0);

// 三个列表都取全量再前端过滤：控制面单项目下的数据量在千级以内，
// 为了搜索单独做后端接口不值得，还要多维护一套分页语义。
const indicatorsQuery = useQuery({
  queryKey: computed(() => queryKeys.indicators()),
  queryFn: () => fetchIndicators(scope.value.project),
});
const rulesQuery = useQuery({
  queryKey: computed(() => queryKeys.rules()),
  queryFn: () => fetchRules(scope.value.project),
});
const alertsQuery = useQuery({
  queryKey: computed(() => queryKeys.alerts()),
  queryFn: () => fetchAlerts(scope.value.project),
});

interface PaletteItem {
  group: string;
  label: string;
  note: string;
  path: string;
  kw?: string;
}

const items = computed<PaletteItem[]>(() => {
  const text = keyword.value.trim().toLowerCase();
  const match = (...fields: string[]) =>
    !text || fields.join(' ').toLowerCase().includes(text);

  const pages: PaletteItem[] = allNavItems
    .filter((item) => can(item.perm) && match(item.label))
    .map((item) => ({ group: '页面', label: item.label, note: item.path, path: item.path }));

  const indicatorItems: PaletteItem[] = (indicatorsQuery.data.value ?? [])
    .filter((item) => text && match(item.name, item.table, item.owner))
    .slice(0, 6)
    .map((item) => ({
      group: '指标',
      label: item.name,
      note: `${item.table} · ${item.owner}`,
      path: '/indicators',
      kw: item.name,
    }));

  const ruleItems: PaletteItem[] = (rulesQuery.data.value ?? [])
    .filter((item) => text && match(item.name, item.desc))
    .slice(0, 6)
    .map((item) => ({
      group: '规则',
      label: item.name,
      note: `${item.level} · ${item.cycle}`,
      path: '/rules',
      kw: item.name,
    }));

  const alertItems: PaletteItem[] = (alertsQuery.data.value ?? [])
    .filter((item) => text && match(item.summary, item.ruleName))
    .slice(0, 6)
    .map((item) => ({
      group: '告警',
      label: item.ruleName,
      note: item.summary,
      path: '/alerts',
      kw: item.ruleName,
    }));

  return [...pages, ...indicatorItems, ...ruleItems, ...alertItems];
});

watch(keyword, () => (active.value = 0));
watch(open, (value) => {
  if (!value) keyword.value = '';
});

function choose(item: PaletteItem) {
  open.value = false;
  router.push(item.kw ? { path: item.path, query: { kw: item.kw } } : { path: item.path });
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    active.value = Math.min(active.value + 1, items.value.length - 1);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    active.value = Math.max(active.value - 1, 0);
  } else if (event.key === 'Enter') {
    const hit = items.value[active.value];
    if (hit) choose(hit);
  }
}
</script>

<template>
  <el-dialog
    v-model="open"
    width="620px"
    :show-close="false"
    align-center
    class="palette"
    @keydown="onKeydown"
  >
    <div class="palette__input">
      <el-icon :size="15"><Search /></el-icon>
      <input
        v-model="keyword"
        autofocus
        placeholder="搜索页面 / 指标 / 规则 / 告警…"
        @keydown="onKeydown"
      />
      <kbd>ESC</kbd>
    </div>

    <div class="palette__list">
      <div v-if="items.length === 0" class="palette__empty">
        没有匹配「{{ keyword }}」的结果
      </div>
      <button
        v-for="(item, index) in items"
        :key="`${item.group}-${item.label}`"
        class="palette__item"
        :class="{ on: index === active }"
        type="button"
        @mouseenter="active = index"
        @click="choose(item)"
      >
        <span class="pill">{{ item.group }}</span>
        <span class="palette__lb">{{ item.label }}</span>
        <span class="palette__note truncate">{{ item.note }}</span>
      </button>
    </div>
  </el-dialog>
</template>

<style scoped>
.palette__input {
  display: flex;
  align-items: center;
  gap: var(--s2);
  padding: var(--s4) var(--s5);
  border-bottom: 1px solid var(--bd);
  color: var(--t3);
}
.palette__input input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: none;
  font-family: inherit;
  font-size: 15px;
  color: var(--t1);
}
.palette__input kbd {
  padding: 0 5px;
  border: 1px solid var(--bd);
  border-radius: var(--r-xs);
  background: var(--panel-soft);
  font-family: var(--mono);
  font-size: 11px;
  line-height: 16px;
}
.palette__list {
  max-height: 420px;
  overflow-y: auto;
  padding: var(--s2);
}
.palette__empty {
  padding: var(--s6);
  text-align: center;
  color: var(--t3);
  font-size: 13.5px;
}
.palette__item {
  display: flex;
  align-items: center;
  gap: var(--s2);
  width: 100%;
  padding: 8px 10px;
  border: none;
  border-radius: var(--r-md);
  background: none;
  font-family: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}
.palette__item.on {
  background: var(--pri-soft);
}
.palette__lb {
  flex: 0 0 auto;
  max-width: 260px;
  color: var(--t1);
  font-weight: 500;
}
.palette__note {
  flex: 1;
  min-width: 0;
  text-align: right;
  color: var(--t3);
  font-size: 12.5px;
}
.pill {
  flex: 0 0 auto;
  padding: 0 6px;
  border-radius: var(--r-xs);
  background: var(--panel-sunken);
  color: var(--t2);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 17px;
}
</style>

<style>
/* 面板本体没有内边距，头尾由 .palette__input / .palette__list 自己控制 */
.palette .el-dialog__header {
  display: none;
}
.palette .el-dialog__body {
  padding: 0;
}
</style>
