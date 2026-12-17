<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { getGateway, listAgents, reloadGateway, saveGateway } from '@/api/controlplane';
import { notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import { queryKeys } from '@/lib/queryKeys';
import { harnessLink } from '@/lib/links';
import { formatDateTime, formatRelative } from '@/lib/format';
import { agentDisplayName } from '@/lib/agentDisplay';
import PageHeader from '@/components/ui/PageHeader.vue';
import PaneCard from '@/components/ui/PaneCard.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import AppNote from '@/components/ui/AppNote.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import FieldLabel from '@/components/ui/FieldLabel.vue';
import MetricCard from '@/components/ui/MetricCard.vue';

const queryClient = useQueryClient();

const {
  data: gateway,
  isLoading,
  error,
  refetch,
} = useQuery({
  queryKey: queryKeys.gateway,
  queryFn: getGateway,
});

const { data: agentRows } = useQuery({
  queryKey: queryKeys.agents,
  queryFn: listAgents,
});

const runtime = computed(() => gateway.value?.runtime ?? null);
const displayNameOf = computed(() => agentDisplayName(agentRows.value));
const mainAgentId = ref<string | null>(null);
const description = ref('');

watch(
  gateway,
  (view) => {
    if (!view) return;
    mainAgentId.value = view.mainAgentId;
    description.value = view.description ?? '';
  },
  { immediate: true },
);

const dirty = computed(
  () =>
    gateway.value !== undefined
    && (
      mainAgentId.value !== gateway.value.mainAgentId
      || description.value !== (gateway.value.description ?? '')
    ),
);

const fallbackName = computed(() => {
  const id = runtime.value?.routerDefault;
  return id ? displayNameOf.value(id) : '未设置';
});

const managedCount = computed(() => runtime.value?.agentIds.length ?? 0);
const candidateCount = computed(() => gateway.value?.candidates.length ?? 0);
const updatedText = computed(() =>
  gateway.value?.updatedAtMs
    ? `${formatRelative(gateway.value.updatedAtMs)}由 ${gateway.value.updatedBy || '系统'} 更新`
    : '尚未保存网关配置',
);

function invalidate() {
  void queryClient.invalidateQueries({ queryKey: queryKeys.gateway });
  void queryClient.invalidateQueries({ queryKey: queryKeys.channels });
}

const saveMutation = useMutation({
  mutationFn: () => saveGateway(mainAgentId.value, description.value),
  onSuccess: (view) => {
    if (view.runtime.built) {
      notifySuccess('网关配置已保存并生效', `主 Agent：${displayNameOf.value(view.runtime.mainAgentId ?? '')}`);
    } else {
      notifyFailure(new Error(view.runtime.note ?? '网关未运行'), '已保存，但网关未运行');
    }
    invalidate();
  },
  onError: (err) => notifyFailure(err, '保存网关配置失败'),
});

const reloadMutation = useMutation({
  mutationFn: reloadGateway,
  onSuccess: (view) => {
    if (view.runtime.built) {
      notifySuccess('网关已重新装配', `纳管 ${view.runtime.agentIds.length} 个智能体`);
    } else {
      notifyFailure(new Error(view.runtime.note ?? '网关未运行'), '消息网关未运行');
    }
    invalidate();
  },
  onError: (err) => notifyFailure(err, '重新装配消息网关失败'),
});
</script>

<template>
  <PageHeader
    title="消息网关"
    subtitle="承接没有命中渠道专属规则的会话，并将消息转交给全局主智能体。"
  >
    <template #actions>
      <el-button
        :loading="reloadMutation.isPending.value"
        @click="reloadMutation.mutate()"
      >
        重新装配
      </el-button>
      <el-button
        type="primary"
        :disabled="!dirty"
        :loading="saveMutation.isPending.value"
        @click="saveMutation.mutate()"
      >
        保存并生效
      </el-button>
    </template>
  </PageHeader>

  <div v-if="isLoading" class="loading">正在读取消息网关状态…</div>

  <EmptyState
    v-else-if="error"
    title="读不到消息网关"
    :hint="(error as Error).message"
  >
    <template #action>
      <el-button @click="refetch()">重新加载</el-button>
    </template>
  </EmptyState>

  <template v-else>
    <AppNote v-if="runtime && !runtime.built" tone="warn" class="gateway-alert">
      <b>消息网关尚未完成装配。</b>
      {{ runtime.note || '请检查主智能体和编排型智能体的运行状态。' }}
    </AppNote>

    <section class="metric-grid" aria-label="消息网关运行概览">
      <MetricCard
        label="网关状态"
        :value="runtime?.built ? '运行中' : '未运行'"
        :badge="{
          text: runtime?.built ? '已装配' : '待处理',
          variant: runtime?.built ? 'ok' : 'err',
        }"
        :footer="runtime?.built ? '渠道消息可以正常进入路由' : '渠道消息暂时无法完成兜底路由'"
      />
      <MetricCard
        label="纳管智能体"
        :value="String(managedCount)"
        unit="个"
        footer="当前运行时已注册的编排型智能体"
      />
      <MetricCard
        label="路由兜底"
        :value="fallbackName"
        footer="所有渠道规则均未命中时使用"
      />
      <MetricCard
        label="最近装配"
        :value="runtime?.loadedAtMs ? formatRelative(runtime.loadedAtMs) : '尚未装配'"
        :footer="runtime?.loadedAtMs
          ? formatDateTime(runtime.loadedAtMs)
          : '保存配置或点击重新装配后更新'"
      />
    </section>

    <section class="flow-card">
      <header class="flow-head">
        <div>
          <h2>消息如何到达智能体</h2>
          <p>渠道消息先匹配专属路由；没有命中时，才由消息网关使用全局主智能体兜底。</p>
        </div>
        <router-link class="flow-link" to="/channels">
          配置渠道与绑定
          <span aria-hidden="true">→</span>
        </router-link>
      </header>

      <div class="flow">
        <article class="flow-step">
          <span class="flow-step__n">01</span>
          <b>渠道规则</b>
          <p>按群聊、用户、账号等条件匹配渠道绑定。</p>
        </article>
        <span class="flow-arrow" aria-hidden="true">→</span>
        <article class="flow-step">
          <span class="flow-step__n">02</span>
          <b>渠道兜底</b>
          <p>规则未命中时，使用该渠道配置的兜底智能体。</p>
        </article>
        <span class="flow-arrow" aria-hidden="true">→</span>
        <article class="flow-step flow-step--gateway">
          <span class="flow-step__n">03</span>
          <b>消息网关</b>
          <p>以上仍未命中时，进入全局兜底路由。</p>
        </article>
        <span class="flow-arrow" aria-hidden="true">→</span>
        <article class="flow-step flow-step--target">
          <span class="flow-step__n">04</span>
          <b>{{ fallbackName }}</b>
          <p>最终接收消息的全局主智能体。</p>
        </article>
      </div>
    </section>

    <div class="gateway-grid">
      <PaneCard title="网关配置" :right="updatedText">
        <el-form label-position="top">
          <div class="form-2col">
            <el-form-item>
              <template #label>
                <FieldLabel
                  label="全局主智能体"
                  help="所有渠道规则都没有命中时，消息最终交给这个编排型智能体。"
                />
              </template>
              <el-select
                v-model="mainAgentId"
                filterable
                clearable
                placeholder="请选择兜底智能体"
              >
                <el-option
                  v-for="name in gateway?.candidates ?? []"
                  :key="name"
                  :label="displayNameOf(name)"
                  :value="name"
                />
              </el-select>
              <p class="field-note">
                候选来自当前运行时已注册的 {{ candidateCount }} 个编排型智能体。
                未设置时，没有渠道规则命中的消息将无法交付。
              </p>
            </el-form-item>

            <el-form-item>
              <template #label>
                <FieldLabel
                  label="配置备注"
                  help="记录选择该主智能体的原因，便于后续维护和审计。"
                />
              </template>
              <el-input
                v-model="description"
                type="textarea"
                :rows="3"
                maxlength="500"
                show-word-limit
                placeholder="例如：用于承接企微和飞书中未配置专属规则的普通咨询"
              />
            </el-form-item>
          </div>

          <AppNote v-if="!mainAgentId" tone="warn">
            <b>还没有设置全局主智能体。</b>
            请选择一个已运行的编排型智能体，再点击“保存并生效”。
          </AppNote>
        </el-form>
      </PaneCard>

      <PaneCard
        title="当前纳管的智能体"
        :right="`${managedCount} 个`"
      >
        <EmptyState
          v-if="managedCount === 0"
          title="暂无可纳管的编排型智能体"
          hint="先创建并启动编排型智能体，网关才能在运行时纳管它们。"
        >
          <template #action>
            <router-link to="/harness">
              <el-button type="primary">前往 Harness 工作台</el-button>
            </router-link>
          </template>
        </EmptyState>

        <div v-else class="managed-list">
          <router-link
            v-for="name in runtime?.agentIds ?? []"
            :key="name"
            class="managed-agent"
            :to="harnessLink(name)"
          >
            <span class="managed-agent__mark" aria-hidden="true">A</span>
            <span class="managed-agent__text">
              <b>{{ displayNameOf(name) }}</b>
              <em>编排型智能体</em>
            </span>
            <AppBadge variant="harness">已纳管</AppBadge>
            <span class="managed-agent__go" aria-hidden="true">→</span>
          </router-link>
        </div>
      </PaneCard>
    </div>
  </template>
</template>

<style scoped>
.gateway-alert {
  margin-bottom: var(--s5);
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--s4);
  margin-bottom: var(--s5);
}

.flow-card {
  padding: var(--s5);
  margin-bottom: var(--s5);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel);
  box-shadow: var(--sh-card);
}

.flow-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s5);
  margin-bottom: var(--s4);
}

.flow-head h2 {
  margin: 0;
  color: var(--t1);
  font-size: 15px;
  font-weight: 600;
}

.flow-head p {
  max-width: 70ch;
  margin: 5px 0 0;
  color: var(--t3);
  font-size: 13px;
  line-height: 1.65;
}

.flow-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  color: var(--pri-ink);
  font-size: 13px;
  font-weight: 600;
}

.flow {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1fr);
  gap: var(--s3);
  align-items: stretch;
}

.flow-step {
  min-width: 0;
  padding: var(--s4);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}

.flow-step--gateway {
  border-color: var(--pri-line);
  background: var(--pri-soft);
}

.flow-step--target {
  border-color: var(--bd-strong);
  background: var(--panel);
}

.flow-step__n {
  display: block;
  margin-bottom: var(--s3);
  color: var(--t3);
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 600;
}

.flow-step b {
  display: block;
  overflow: hidden;
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.flow-step p {
  margin: 6px 0 0;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.55;
}

.flow-arrow {
  align-self: center;
  color: var(--bd-strong);
  font-size: 16px;
}

.gateway-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(320px, 0.65fr);
  gap: var(--s4);
  align-items: start;
}

.field-note {
  margin: 7px 0 0;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.55;
}

.managed-list {
  display: grid;
  gap: var(--s2);
}

.managed-agent {
  display: flex;
  align-items: center;
  gap: var(--s3);
  min-height: 58px;
  padding: 9px 10px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-md);
  color: inherit;
  transition:
    border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease);
}

.managed-agent:hover {
  border-color: var(--pri-line);
  background: var(--pri-soft);
}

.managed-agent__mark {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  border-radius: var(--r-sm);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 12px;
  font-weight: 700;
}

.managed-agent__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.managed-agent__text b,
.managed-agent__text em {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.managed-agent__text b {
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 600;
}

.managed-agent__text em {
  margin-top: 2px;
  color: var(--t3);
  font-size: 12px;
  font-style: normal;
}

.managed-agent__go {
  color: var(--t3);
  font-size: 14px;
}

@media (max-width: 1180px) {
  .metric-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .gateway-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 900px) {
  .metric-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .flow-head {
    flex-direction: column;
  }

  .flow {
    grid-template-columns: minmax(0, 1fr);
  }

  .flow-arrow {
    justify-self: center;
    transform: rotate(90deg);
  }
}
</style>
