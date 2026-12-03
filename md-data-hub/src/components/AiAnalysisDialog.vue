<script setup lang="ts">
/*
 * AI 智能归因分析弹窗：四个 Tab 对应分析的四步（维度下钻 → 链路诊断 → 基线对比 → 结论处置）。
 *
 * 分成 Tab 而不是一屏长滚动，是因为这四块的阅读节奏完全不同：
 * 前两块是「找定位」，用户会来回对照；后两块是「下判断」，需要连着读。
 * 堆在一起时用户会在中途失去上下文。
 */
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { fetchAiAnalysis } from '@/api/ai';
import { queryKeys } from '@/lib/queryKeys';
import { formatDateTime, formatRelative } from '@/lib/format';
import LevelBadge from './ui/LevelBadge.vue';
import AppBadge from './ui/AppBadge.vue';
import StatusDot from './ui/StatusDot.vue';
import BarList from './ui/BarList.vue';
import type { AiBaselineRow } from '@/api/types';
import type { BadgeVariant } from './ui/types';

const props = defineProps<{ alertId: number | null }>();
const open = defineModel<boolean>({ default: false });

const tab = ref(0);

const { data, isLoading, error } = useQuery({
  queryKey: computed(() => queryKeys.aiAnalysis(props.alertId ?? 0)),
  queryFn: () => fetchAiAnalysis(props.alertId as number),
  enabled: computed(() => props.alertId !== null),
});

// 每次打开都回到第一个 Tab：上一次停在「结论处置」，这次看的是另一条告警，
// 直接落在结论上会让用户以为这就是全部分析。
watch(open, (value) => {
  if (value) tab.value = 0;
});

const LINK_TONE: Record<'ok' | 'warn' | 'err', 'ok' | 'run' | 'err'> = {
  ok: 'ok',
  warn: 'run',
  err: 'err',
};

const VERDICT_TEXT: Record<'ok' | 'warn' | 'err', string> = {
  ok: '正常',
  warn: '偏离',
  err: '异常',
};

const VERDICT_VARIANT: Record<AiBaselineRow['verdict'], BadgeVariant> = {
  ok: 'ok',
  warn: 'warn',
  err: 'err',
};

/*
 * el-table 的插槽 row 是 any，模板里直接 VERDICT_TEXT[row.verdict] 会命中 TS7053
 * （用 any 下标 Record 是隐式 any）。收口成有类型的取值函数，模板里就不必写断言。
 */
const verdictText = (row: AiBaselineRow) => VERDICT_TEXT[row.verdict];
const verdictVariant = (row: AiBaselineRow) => VERDICT_VARIANT[row.verdict];

/** 维度下钻按「异常量」倒序：用户关心的是哪一档贡献了最多异常，不是字典序。 */
const dimensionsByAnomaly = computed(() =>
  [...(data.value?.dimensions ?? [])].sort((a, b) => b.anomalies - a.anomalies),
);

const deltaText = (delta: number) => `${delta > 0 ? '+' : ''}${(delta * 100).toFixed(1)}%`;
</script>

<template>
  <el-dialog v-model="open" width="960px" align-center class="ai-dlg" :show-close="false">
    <template #header>
      <div class="hd">
        <div class="hd__l">
          <h2>AI 智能归因分析</h2>
          <span v-if="data" class="hd__meta">
            {{ data.model }} · 生成于 {{ formatRelative(data.generatedAt) }}
          </span>
        </div>
        <el-button @click="open = false">关闭</el-button>
      </div>
    </template>

    <div v-if="isLoading" class="loading">正在读取归因结论…</div>
    <div v-else-if="error" class="note">
      该告警还没有归因结论。<b>可以先在告警列表点击「AI 分析」发起一次。</b>
    </div>

    <template v-else-if="data">
      <!-- 风险提示条：方舟的弹窗顶部也有这么一条，作用是让用户在读细节前
           先建立「这条结论有置信度、不是定论」的预期。 -->
      <div class="risk">
        <span class="risk__ic">⚠</span>
        <div>
          <b>风险提示：</b>本结论由大模型基于历史数据与当前告警生成，
          <b>置信度 {{ (data.conclusion.confidence * 100).toFixed(0) }}%</b>，
          需人工复核后再执行处置动作。
        </div>
      </div>

      <el-tabs v-model="tab" class="tabs">
        <!-- ---------------- 1 维度下钻 ---------------- -->
        <el-tab-pane :label="`1 维度下钻`" :name="0">
          <div class="note mb">
            按各维度拆分异常贡献，<b>异常占比显著高于大盘的维度</b>即为本次告警的主要贡献方。
          </div>
          <el-table :data="dimensionsByAnomaly" size="small" max-height="380">
            <el-table-column label="维度" width="120">
              <template #default="{ row }"><span class="strong">{{ row.dimension }}</span></template>
            </el-table-column>
            <el-table-column label="取值" min-width="130" prop="value" />
            <el-table-column label="样本量" width="100" align="right">
              <template #default="{ row }"><span class="mono">{{ row.total.toLocaleString('en-US') }}</span></template>
            </el-table-column>
            <el-table-column label="异常量" width="100" align="right">
              <template #default="{ row }"><span class="mono">{{ row.anomalies.toLocaleString('en-US') }}</span></template>
            </el-table-column>
            <el-table-column label="异常占比" width="180">
              <template #default="{ row }">
                <div class="ratio">
                  <div class="ratio__track"><i :style="{ width: `${Math.min(100, row.ratio * 100).toFixed(1)}%` }" /></div>
                  <span class="ratio__n">{{ (row.ratio * 100).toFixed(1) }}%</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="判断" min-width="220" prop="note" />
          </el-table>
        </el-tab-pane>

        <!-- ---------------- 2 链路诊断 ---------------- -->
        <el-tab-pane label="2 链路诊断" :name="1">
          <div class="note mb">
            <b>最早出现偏离的节点</b>通常就是故障源；下游节点状态一致恶化，属于传导结果。
          </div>
          <ol class="chain">
            <li v-for="step in data.link" :key="step.order" class="chain__step">
              <span class="ordnum">{{ step.order }}</span>
              <div class="chain__body">
                <div class="chain__top">
                  <span class="strong">{{ step.node }}</span>
                  <AppBadge :variant="step.status === 'ok' ? 'ok' : step.status === 'warn' ? 'warn' : 'err'">
                    {{ VERDICT_TEXT[step.status] }}
                  </AppBadge>
                  <span class="chain__at">{{ formatDateTime(step.at) }}</span>
                </div>
                <p class="chain__note">{{ step.note }}</p>
              </div>
            </li>
          </ol>
        </el-tab-pane>

        <!-- ---------------- 3 基线对比 ---------------- -->
        <el-tab-pane label="3 基线对比" :name="2">
          <div class="note mb">
            与<b>上周、上月、同期其他站点</b>三条基线对照，排除「业务本身就在这个水位」的可能。
          </div>
          <el-table :data="data.baseline" size="small">
            <el-table-column label="指标" min-width="180" prop="metric" />
            <el-table-column label="当前值" width="120" align="right">
              <template #default="{ row }"><span class="mono">{{ row.current }}{{ row.unit }}</span></template>
            </el-table-column>
            <el-table-column label="基线值" width="120" align="right">
              <template #default="{ row }"><span class="mono">{{ row.baseline }}{{ row.unit }}</span></template>
            </el-table-column>
            <el-table-column label="偏差" width="110" align="right">
              <template #default="{ row }">
                <span class="mono" :class="row.verdict === 'err' ? 'down' : row.verdict === 'warn' ? 'warn' : ''">
                  {{ deltaText(row.delta) }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="判断" width="90">
              <template #default="{ row }">
                <AppBadge :variant="verdictVariant(row)">{{ verdictText(row) }}</AppBadge>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <!-- ---------------- 4 结论处置 ---------------- -->
        <el-tab-pane label="4 结论处置" :name="3">
          <div class="concl">
            <div class="concl__top">
              <LevelBadge :level="data.conclusion.severity" />
              <h3>{{ data.conclusion.title }}</h3>
            </div>
            <p class="concl__sum">{{ data.conclusion.summary }}</p>

            <h4 class="concl__h">建议处置动作</h4>
            <ol class="acts">
              <li v-for="(action, index) in data.conclusion.actions" :key="action">
                <span class="ordnum">{{ index + 1 }}</span>
                <span>{{ action }}</span>
              </li>
            </ol>

            <div class="concl__meta">
              <span>建议负责人：<b>{{ data.conclusion.owner }}</b></span>
              <span>置信度：<b>{{ (data.conclusion.confidence * 100).toFixed(0) }}%</b></span>
            </div>
          </div>

          <h4 class="concl__h">操作审计</h4>
          <ul class="audit">
            <li v-for="entry in data.auditLog" :key="`${entry.at}-${entry.action}`">
              <StatusDot tone="wait" />
              <span class="mono">{{ formatDateTime(entry.at) }}</span>
              <span class="strong">{{ entry.actor }}</span>
              <span>{{ entry.action }}</span>
            </li>
          </ul>
        </el-tab-pane>
      </el-tabs>
    </template>
  </el-dialog>
</template>

<style scoped>
.hd {
  display: flex;
  align-items: center;
  gap: var(--s3);
}
.hd__l {
  display: flex;
  align-items: baseline;
  gap: var(--s3);
  min-width: 0;
}
.hd h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.hd__meta {
  color: var(--t3);
  font-size: 12.5px;
  font-family: var(--mono);
}
.hd .el-button {
  margin-left: auto;
}

.risk {
  display: flex;
  gap: var(--s2);
  padding: 10px 12px;
  margin-bottom: var(--s4);
  border: 1px solid var(--amb-line);
  border-radius: var(--r-md);
  background: var(--amb-bg);
  color: var(--amb);
  font-size: 13px;
  line-height: 1.65;
}
.risk b {
  color: var(--t1);
}
.risk__ic {
  flex: 0 0 auto;
  font-size: 14px;
  line-height: 1.5;
}

.ratio {
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.ratio__track {
  flex: 1;
  height: 6px;
  background: var(--panel-sunken);
  border-radius: 3px;
  overflow: hidden;
}
.ratio__track i {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--red);
}
.ratio__n {
  width: 46px;
  text-align: right;
  color: var(--t2);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.chain {
  margin: 0;
  padding: 0;
  list-style: none;
}
.chain__step {
  display: flex;
  gap: var(--s3);
  padding: var(--s3) 0;
  border-bottom: 1px solid var(--bd-soft);
}
.chain__step:last-child {
  border-bottom: none;
}
.chain__body {
  flex: 1;
  min-width: 0;
}
.chain__top {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: 4px;
}
.chain__at {
  margin-left: auto;
  color: var(--t3);
  font-size: 12px;
  font-family: var(--mono);
}
.chain__note {
  margin: 0;
  color: var(--t2);
  font-size: 13px;
  line-height: 1.6;
}

.concl {
  padding: var(--s4);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel-soft);
}
.concl__top {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-bottom: var(--s2);
}
.concl__top h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--t1);
  text-transform: none;
  letter-spacing: 0;
}
.concl__sum {
  margin: 0;
  color: var(--t2);
  font-size: 13.5px;
  line-height: 1.7;
}
.concl__h {
  margin: var(--s4) 0 var(--s2);
  font-size: 13px;
  font-weight: 600;
  color: var(--t2);
}
.concl__meta {
  display: flex;
  gap: var(--s5);
  margin-top: var(--s4);
  padding-top: var(--s3);
  border-top: 1px solid var(--bd);
  color: var(--t3);
  font-size: 13px;
}
.concl__meta b {
  color: var(--t1);
}

.acts {
  margin: 0;
  padding: 0;
  list-style: none;
}
.acts li {
  display: flex;
  align-items: flex-start;
  gap: var(--s2);
  padding: 5px 0;
  color: var(--t2);
  font-size: 13.5px;
  line-height: 1.65;
}
.audit {
  margin: 0;
  padding: 0;
  list-style: none;
}
.audit li {
  display: flex;
  align-items: center;
  gap: var(--s2);
  padding: 6px 0;
  border-bottom: 1px solid var(--bd-soft);
  color: var(--t2);
  font-size: 13px;
}
.audit li:last-child {
  border-bottom: none;
}
.down {
  color: var(--red);
}
.warn {
  color: var(--amb);
}
</style>

<style>
.ai-dlg .el-dialog__header {
  padding: var(--s4) var(--s5);
}
.ai-dlg .el-dialog__body {
  padding: 0 var(--s5) var(--s5);
}
</style>
