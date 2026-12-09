<script setup lang="ts">
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { getMiddlewareChain, listAgents, listMiddlewareCatalog } from '@/api/controlplane';
import type { AgentRow, MiddlewareMeta } from '@/api/controlplane/types';
import { queryKeys } from '@/lib/queryKeys';
import { agentDisplayName } from '@/lib/agentDisplay';
import PageHeader from '@/components/ui/PageHeader.vue';
import PaneCard from '@/components/ui/PaneCard.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import DataPager from '@/components/ui/DataPager.vue';

const { data: catalog, isLoading } = useQuery({
  queryKey: queryKeys.middlewareCatalog,
  queryFn: listMiddlewareCatalog,
});
const { data: chain } = useQuery({ queryKey: queryKeys.middlewareChain, queryFn: getMiddlewareChain });
const { data: agents, isLoading: agentsLoading } = useQuery({
  queryKey: queryKeys.agents,
  queryFn: listAgents,
});
const displayNameOf = computed(() => agentDisplayName(agents.value));

const MIDDLEWARE_LABELS: Record<string, string> = {
  agentRunTraceMiddleware: '运行链路观测',
  digiClawTraceMiddleware: '运行链路观测',
  workspaceConfigSyncMiddleware: '工作区配置同步',
  reactContextGuardMiddleware: '上下文保护',
};

function middlewareLabel(name: string): string {
  const item = catalog.value?.find((row) => row.beanName === name);
  const known = Object.entries(MIDDLEWARE_LABELS).find(
    ([key]) => key.toLowerCase() === name.toLowerCase(),
  )?.[1];
  const readableName = name
    .replace(/Middleware$/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  return known ?? item?.simpleName.replace(/Middleware$/, '') ?? (readableName || '自定义中间件');
}

const mountedBy = computed(() => {
  const map = new Map<string, string[]>();
  for (const row of agents.value ?? []) {
    for (const beanName of row.middleware ?? []) {
      const owners = map.get(beanName) ?? [];
      owners.push(displayNameOf.value(row.agentName));
      map.set(beanName, owners);
    }
  }
  return map;
});

const mountedOf = (beanName: string) => mountedBy.value.get(beanName) ?? [];

const globalChain = computed(() => chain.value?.global ?? []);

const mountedAgents = computed(() =>
  (agents.value ?? []).filter((row) => (row.middleware?.length ?? 0) > 0),
);
const agentPage = ref(1);
const agentPageSize = ref(10);
const agentRows = computed(() =>
  mountedAgents.value.slice(
    (agentPage.value - 1) * agentPageSize.value,
    agentPage.value * agentPageSize.value,
  ),
);

const detail = ref<{ title: string; caption: string; items: string[] } | null>(null);
const detailOpen = ref(false);

function openBean(row: MiddlewareMeta) {
  detail.value = {
    title: middlewareLabel(row.beanName),
    caption: '已启用此能力的 Agent',
    items: mountedOf(row.beanName),
  };
  detailOpen.value = true;
}

function openAgent(row: AgentRow) {
  detail.value = {
    title: row.displayName,
    caption: '这个 Agent 已启用的扩展能力',
    items: (row.middleware ?? []).map(middlewareLabel),
  };
  detailOpen.value = true;
}
</script>

<template>
  <PageHeader
    title="中间件"
    subtitle="查看全局执行顺序、可用扩展能力，以及各 Agent 的启用情况。"
  />

  <div class="overview-grid">
    <PaneCard title="全局执行顺序" :right="`${globalChain.length} 项`">
      <ol v-if="globalChain.length > 0" class="flow">
        <li v-for="(name, index) in globalChain" :key="name" class="flow__item">
          <span class="flow__index">{{ index + 1 }}</span>
          <div class="flow__body">
            <b>{{ middlewareLabel(name) }}</b>
            <span>全局启用</span>
          </div>
        </li>
      </ol>
      <p v-else class="hint">当前没有全局中间件。</p>
    </PaneCard>

    <PaneCard title="中间件目录" :right="`${catalog?.length ?? 0} 种`">
      <div v-if="(catalog?.length ?? 0) > 0" class="catalog-list">
        <button
          v-for="row in catalog"
          :key="row.beanName"
          type="button"
          class="catalog-item"
          :disabled="mountedOf(row.beanName).length === 0"
          @click="openBean(row)"
        >
          <span class="catalog-item__main">
            <b>{{ middlewareLabel(row.beanName) }}</b>
            <small>
              {{ mountedOf(row.beanName).length > 0
                ? `${mountedOf(row.beanName).length} 个 Agent 已启用`
                : '暂无 Agent 启用' }}
            </small>
          </span>
          <span class="catalog-item__count">
            {{ mountedOf(row.beanName).length }}
          </span>
          <span class="catalog-item__arrow" aria-hidden="true">›</span>
        </button>
      </div>
      <EmptyState v-else title="还没有可用中间件" />
    </PaneCard>
  </div>

  <TableCard
    title="Agent 挂载情况"
    :count="mountedAgents.length"
    :loading="agentsLoading"
  >
    <EmptyState
      v-if="mountedAgents.length === 0"
      title="还没有 Agent 启用中间件"
      hint="在 Agent 详情的引用配置中启用中间件后，挂载关系会显示在这里。"
    />
    <el-table
      v-else
      :data="agentRows"
      row-key="agentName"
      @row-click="openAgent"
    >
      <el-table-column label="Agent" min-width="300" show-overflow-tooltip>
        <template #default="{ row }">
          <span class="strong">{{ row.displayName }}</span>
        </template>
      </el-table-column>
      <el-table-column label="已启用能力" width="180">
        <template #default="{ row }">
          <button
            type="button"
            class="meta-summary"
            :aria-label="`查看 ${row.displayName} 已启用的中间件`"
            @click.stop="openAgent(row)"
          >
            <span>{{ row.middleware?.length ?? 0 }} 项</span>
          </button>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="90" align="right">
        <template #default="{ row }">
          <el-button link type="primary" @click.stop="openAgent(row)">详情</el-button>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>
  <DataPager
    v-if="mountedAgents.length > agentPageSize"
    v-model:page="agentPage"
    v-model:page-size="agentPageSize"
    :total="mountedAgents.length"
  />

  <el-drawer v-model="detailOpen" :with-header="false" size="460px" destroy-on-close>
    <div v-if="detail" class="mwd">
      <header class="mwd__hd">
        <div>
          <h2>{{ detail.title }}</h2>
          <p>{{ detail.caption }}</p>
        </div>
        <el-button @click="detailOpen = false">关闭</el-button>
      </header>
      <div v-if="detail.items.length > 0" class="mwd__list">
        <div v-for="(name, index) in detail.items" :key="name" class="mwd__it">
          <span class="ordnum">{{ index + 1 }}</span>
          <b>{{ name }}</b>
        </div>
      </div>
      <EmptyState v-else title="没有挂载项" />
    </div>
  </el-drawer>
</template>

<style scoped>
.overview-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(320px, 0.8fr);
  gap: var(--s4);
  margin-bottom: var(--s5);
}
.flow,
.catalog-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.flow {
  display: grid;
  gap: var(--s2);
}
.flow__item {
  display: flex;
  align-items: center;
  gap: var(--s3);
  min-height: 52px;
  padding: 10px var(--s3);
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
}
.flow__index {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: 0 0 auto;
  border-radius: var(--r-sm);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.flow__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.flow__body b {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--t1);
}
.flow__body span {
  color: var(--t3);
  font-size: 12px;
}
.catalog-list {
  display: grid;
  gap: var(--s2);
}
.catalog-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--s3);
  width: 100%;
  min-height: 52px;
  padding: 9px var(--s3);
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.catalog-item:hover:not(:disabled) {
  border-color: var(--pri-line);
  background: var(--pri-soft);
}
.catalog-item:focus-visible {
  outline: 2px solid var(--pri);
  outline-offset: 2px;
}
.catalog-item:disabled {
  cursor: default;
  opacity: 0.62;
}
.catalog-item__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.catalog-item__main b {
  overflow: hidden;
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.catalog-item__main small {
  color: var(--t3);
  font-size: 12px;
}
.catalog-item__count {
  min-width: 30px;
  color: var(--t1);
  font-size: 18px;
  font-weight: 650;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.catalog-item__arrow {
  color: var(--t3);
  font-size: 18px;
  line-height: 1;
}
.mwd__hd {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s4);
  padding-bottom: var(--s4);
  border-bottom: 1px solid var(--bd-soft);
}
.mwd__hd h2 {
  margin: 0;
  font-size: 16px;
}
.mwd__hd p {
  margin: 4px 0 0;
  color: var(--t3);
  font-size: 12.5px;
}
.mwd__list {
  padding-top: var(--s2);
}
.mwd__it {
  display: flex;
  align-items: center;
  gap: var(--s3);
  padding: 10px 0;
  border-bottom: 1px solid var(--bd-soft);
}
.mwd__it:last-child {
  border-bottom: none;
}
.mwd__it b {
  font-size: 13.5px;
  font-weight: 600;
}
@media (max-width: 1000px) {
  .overview-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
