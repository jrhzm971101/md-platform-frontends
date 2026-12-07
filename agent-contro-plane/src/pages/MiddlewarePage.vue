<script setup lang="ts">
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { getMiddlewareChain, listAgents, listMiddlewareCatalog } from '@/api/controlplane';
import type { AgentRow, MiddlewareMeta } from '@/api/controlplane/types';
import { queryKeys } from '@/lib/queryKeys';
import { agentDisplayName } from '@/lib/agentDisplay';
import PaneCard from '@/components/ui/PaneCard.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import DataPager from '@/components/ui/DataPager.vue';

const { data: catalog, isLoading } = useQuery({
  queryKey: queryKeys.middlewareCatalog,
  queryFn: listMiddlewareCatalog,
});
const { data: chain } = useQuery({ queryKey: queryKeys.middlewareChain, queryFn: getMiddlewareChain });
const { data: agents } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });
const displayNameOf = computed(() => agentDisplayName(agents.value));

const MIDDLEWARE_LABELS: Record<string, string> = {
  agentRunTraceMiddleware: '运行链路观测',
  digiClawTraceMiddleware: '运行链路观测',
  workspaceConfigSyncMiddleware: '工作区配置同步',
  reactContextGuardMiddleware: '上下文保护',
};

function middlewareLabel(name: string): string {
  const item = catalog.value?.find((row) => row.beanName === name);
  return MIDDLEWARE_LABELS[name] ?? item?.simpleName.replace(/Middleware$/, '') ?? '自定义中间件';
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
const catalogPage = ref(1);
const catalogPageSize = ref(10);
const agentPage = ref(1);
const agentPageSize = ref(10);
const catalogRows = computed(() =>
  (catalog.value ?? []).slice(
    (catalogPage.value - 1) * catalogPageSize.value,
    catalogPage.value * catalogPageSize.value,
  ),
);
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
  <div class="split">
    <div class="stack">
      <TableCard :loading="isLoading">
        <EmptyState
          v-if="(catalog?.length ?? 0) === 0"
          title="还没有可用中间件"
        />
        <el-table v-else :data="catalogRows">
          <el-table-column label="中间件" min-width="260">
            <template #default="{ row }">
              <span class="strong">{{ middlewareLabel(row.beanName) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="挂载数" width="100" align="right">
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                :disabled="mountedOf(row.beanName).length === 0"
                @click="openBean(row)"
              >
                {{ mountedOf(row.beanName).length }}
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </TableCard>
      <DataPager
        v-if="!isLoading && (catalog?.length ?? 0) > 0"
        v-model:page="catalogPage"
        v-model:page-size="catalogPageSize"
        :total="catalog?.length ?? 0"
      />

      <TableCard>
        <EmptyState
          v-if="mountedAgents.length === 0"
          title="还没有 agent 挂中间件"
        />
        <el-table v-else :data="agentRows">
          <el-table-column label="Agent" min-width="200">
            <template #default="{ row }"><span class="strong">{{ row.displayName }}</span></template>
          </el-table-column>
          <el-table-column label="数量" width="90" align="right">
            <template #default="{ row }"><span class="mono">{{ row.middleware?.length ?? 0 }}</span></template>
          </el-table-column>
          <el-table-column label="操作" width="90" align="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openAgent(row)">查看</el-button>
            </template>
          </el-table-column>
        </el-table>
      </TableCard>
      <DataPager
        v-if="mountedAgents.length > 0"
        v-model:page="agentPage"
        v-model:page-size="agentPageSize"
        :total="mountedAgents.length"
      />
    </div>

    <div class="stack">
      <PaneCard title="全局链">
        <div v-for="(name, index) in globalChain" :key="name" class="mw">
          <span class="ordnum">{{ index + 1 }}</span>
          <div class="mw-body"><b>{{ middlewareLabel(name) }}</b></div>
        </div>
        <p v-if="globalChain.length === 0" class="hint">没有全局中间件。</p>
      </PaneCard>
    </div>
  </div>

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
.mw {
  display: flex;
  align-items: center;
  gap: var(--s3);
  padding: 9px 0;
  border-bottom: 1px solid var(--bd-soft);
}
.mw:last-of-type {
  border-bottom: none;
}
.mw-body {
  flex: 1;
  min-width: 0;
}
.mw-body b {
  font-size: 13.5px;
  font-weight: 600;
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
</style>
