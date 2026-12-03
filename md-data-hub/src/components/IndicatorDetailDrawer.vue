<script setup lang="ts">
/*
 * 指标详情抽屉：走势 + 口径 + 血缘 + 自检。
 *
 * 指标详情最重要的不是「当前值是多少」（列表里已经有了），
 * 而是「这个值是怎么算出来的、坏了会影响谁」—— 所以口径 SQL 和血缘
 * 占了抽屉一半的篇幅，走势图只是用来判断「是不是真的异常」。
 */
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import { checkIndicatorConnection, fetchIndicator } from '@/api/indicators';
import { queryKeys } from '@/lib/queryKeys';
import { GRANULARITY_TEXT, TYPE_TEXT, formatDateTime, formatMetricValue } from '@/lib/format';
import KVList from './ui/KVList.vue';
import AppBadge from './ui/AppBadge.vue';
import TrendChart from './ui/TrendChart.vue';

const props = defineProps<{ indicatorId: number | null }>();
const open = defineModel<boolean>({ default: false });
const emit = defineEmits<{ edit: [id: number] }>();

const checking = ref(false);
const checkResult = ref<{ ok: boolean; note: string } | null>(null);

const { data, isLoading } = useQuery({
  queryKey: computed(() => queryKeys.indicator(props.indicatorId ?? 0)),
  queryFn: () => fetchIndicator(props.indicatorId as number),
  enabled: computed(() => props.indicatorId !== null),
});

/** 状态型指标的序列没有走势意义，只画一条「当前状态」带。 */
const isStateType = computed(() => data.value?.type === 'STATE');

const series = computed(() =>
  isStateType.value
    ? []
    : [{ key: 'value', label: data.value?.name ?? '', unit: data.value?.unit ?? '' }],
);

const points = computed(() =>
  (data.value?.series ?? []).map((point) => ({ date: point.at, values: { value: point.value } })),
);

async function runCheck() {
  if (!props.indicatorId) return;
  checking.value = true;
  try {
    checkResult.value = await checkIndicatorConnection(props.indicatorId);
    ElMessage[checkResult.value.ok ? 'success' : 'warning'](checkResult.value.note);
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    checking.value = false;
  }
}
</script>

<template>
  <el-drawer v-model="open" size="560px" :with-header="false" class="ind-drawer">
    <div v-if="isLoading" class="loading">加载中…</div>
    <template v-else-if="data">
      <header class="ih">
        <div class="ih__top">
          <AppBadge :variant="data.type === 'STATE' ? 'info' : data.type === 'STATISTICAL' ? 'neutral' : 'pri'">
            {{ TYPE_TEXT[data.type] }}
          </AppBadge>
          <AppBadge :variant="data.visibility === 'PUBLISHED' ? 'ok' : 'warn'">
            {{ data.visibility === 'PUBLISHED' ? '已发布' : '草稿' }}
          </AppBadge>
          <AppBadge :variant="data.status === 'ONLINE' ? 'ok' : 'off'">{{ data.status }}</AppBadge>
          <el-button class="ih__edit" @click="emit('edit', data.id)">编辑</el-button>
        </div>
        <h2>{{ data.name }}</h2>
        <p class="ih__desc">{{ data.desc }}</p>
        <div class="ih__val">
          <span class="ih__v">{{ formatMetricValue(data.baseValue, data.unit) }}</span>
          <span class="hint">{{ data.freq }} · {{ GRANULARITY_TEXT[data.granularity] }}</span>
        </div>
      </header>

      <section class="sec">
        <h3>近 7 天取值</h3>
        <TrendChart v-if="series.length" :series="series" :points="points" :height="180" />
        <div v-else-if="isStateType" class="stateband">
          <span class="hint">状态型指标不画折线，只记录当前状态：</span>
          <span class="stateband__v mono">{{ data.baseValue }}</span>
        </div>
        <div v-else class="stateband">
          <span class="hint">
            本地权威层还没有这条指标的数据（或该窗口内所有日期都缺分子分母而无法重算）。
            缺失的日期不会补点 —— 补 0 会被误读成「指标掉到 0」。
          </span>
        </div>
        <p class="hint mt">
          序列来自宽表 {{ data.table }} 的日分区，缺失分区不补点 —— 补 0 会被误读成「指标掉到 0」。
        </p>
      </section>

      <section class="sec">
        <h3>口径与来源</h3>
        <KVList
          :items="[
            { label: '指标 ID', value: String(data.id), mono: true },
            { label: '项目', value: data.project },
            { label: '宽表', value: data.table, mono: true },
            { label: '口径 SQL', value: data.sql, mono: true },
            { label: '负责团队', value: data.owner },
            { label: '更新频率', value: data.freq },
            { label: '最近更新', value: formatDateTime(data.updatedAt) },
          ]"
        />
        <div class="tags">
          <span v-for="tag in data.tags" :key="tag" class="tag-chip">{{ tag }}</span>
        </div>
      </section>

      <section class="sec">
        <h3>口径 SQL</h3>
        <pre class="j">{{ data.sqlText }}</pre>
      </section>

      <section class="sec">
        <h3>血缘</h3>
        <div class="lin">
          <div class="lin__col">
            <em>上游来源</em>
            <span v-for="item in data.lineage.upstream" :key="item" class="lin__it mono">{{ item }}</span>
          </div>
          <div class="lin__col">
            <em>下游消费</em>
            <span v-for="item in data.lineage.downstream" :key="item" class="lin__it">{{ item }}</span>
          </div>
        </div>
      </section>

      <section class="sec">
        <h3>连通性自检</h3>
        <div class="chk" :class="data.lastCheck.ok ? 'ok' : 'err'">
          <span>{{ data.lastCheck.ok ? '连通正常' : '自检失败' }}</span>
          <span class="hint">{{ formatDateTime(data.lastCheck.at) }}</span>
        </div>
        <p class="hint mt">{{ checkResult?.note ?? data.lastCheck.note }}</p>
        <el-button class="mt" :loading="checking" @click="runCheck">立即自检</el-button>
      </section>

      <section class="sec">
        <h3>关联告警</h3>
        <p class="hint">
          共 <b>{{ data.ruleCount }}</b> 条启用规则引用该指标，规则 ID：
          <span class="mono">{{ data.ruleIds.join('、') || '—' }}</span>
        </p>
      </section>
    </template>
  </el-drawer>
</template>

<style scoped>
.ih {
  padding-bottom: var(--s4);
  border-bottom: 1px solid var(--bd);
}
.ih__top {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: var(--s3);
}
.ih__edit {
  margin-left: auto;
}
.ih h2 {
  margin: 0 0 6px;
  font-size: 17px;
  font-weight: 600;
}
.ih__desc {
  margin: 0 0 var(--s3);
  color: var(--t2);
  font-size: 13.5px;
  line-height: 1.7;
}
.ih__val {
  display: flex;
  align-items: baseline;
  gap: var(--s3);
}
.ih__v {
  font-size: 32px;
  font-weight: 600;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}

.sec {
  padding: var(--s4) 0;
  border-bottom: 1px solid var(--bd-soft);
}
.sec:last-child {
  border-bottom: none;
}
.sec h3 {
  margin: 0 0 var(--s3);
}

.stateband {
  display: flex;
  align-items: center;
  gap: var(--s2);
  padding: 14px;
  background: var(--panel-sunken);
  border-radius: var(--r-md);
}
.stateband__v {
  font-size: 15px;
  font-weight: 600;
  color: var(--t1);
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: var(--s3);
}

.lin {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--s4);
}
.lin__col {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.lin__col em {
  font-style: normal;
  color: var(--t3);
  font-size: 12px;
  margin-bottom: 2px;
}
.lin__it {
  padding: 5px 8px;
  background: var(--panel-soft);
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  color: var(--t2);
  font-size: 12.5px;
  word-break: break-all;
}

.chk {
  display: flex;
  align-items: center;
  gap: var(--s2);
  padding: 10px 12px;
  border-radius: var(--r-md);
  font-size: 13.5px;
  font-weight: 600;
}
.chk.ok {
  background: var(--grn-bg);
  border: 1px solid var(--grn-line);
  color: var(--grn);
}
.chk.err {
  background: var(--red-bg);
  border: 1px solid var(--red-line);
  color: var(--red);
}
.chk .hint {
  margin-left: auto;
  font-weight: 400;
}
</style>

<style>
.ind-drawer .el-drawer__body {
  padding: var(--s5);
}
</style>
