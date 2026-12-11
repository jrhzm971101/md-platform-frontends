<script setup lang="ts">
/*
 * 规则新建 / 编辑向导：四步（基础信息 → 规则配置 → 规则测试 → 发布设置）。
 *
 * 为什么必须分步：一条规则同时涉及「选哪些指标」「用什么阈值窗口」
 * 「连中几次才告警」「发给谁、多久静默」四组决策，全铺在一屏里
 * 用户会漏填静默期和连中次数 —— 而这两个恰恰是最容易造成告警风暴的参数。
 *
 * 第一步顶部的「AI 智能填充」是入口级的减负：用一句话描述需求，
 * 由大模型填出名称/描述/级别/周期，但阈值条件仍然要人工配，
 * 因为模型无法知道用户数仓里真实存在的指标和量级。
 */
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { useQuery } from '@tanstack/vue-query';
import { createRule, dryRunRule, updateRule } from '@/api/rules';
import { parseRuleDraft } from '@/api/ai';
import { fetchIndicators } from '@/api/indicators';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { formatCondition } from '@/lib/condition';
import { formatSilence } from '@/lib/format';
import type { AlertLevel, Channel, CompareOp, Rule, RuleCondition, ValueWindow } from '@/api/types';
import FilterField from './ui/FilterField.vue';
import LevelBadge from './ui/LevelBadge.vue';

const props = defineProps<{ rule?: Rule | null; accounts: string[] }>();
const open = defineModel<boolean>({ default: false });
const emit = defineEmits<{ saved: [] }>();

const step = ref(0);
const aiText = ref('');
const aiLoading = ref(false);
const submitting = ref(false);

const OPS: CompareOp[] = ['>', '>=', '<', '<=', '=', '!=', 'IN', 'NOT IN'];
const WINDOWS: Array<{ value: ValueWindow; label: string }> = [
  { value: 'current', label: '当前值' },
  { value: '1D_AVG', label: '1日均' },
  { value: '7D_AVG', label: '7日均' },
];
const LEVELS: AlertLevel[] = ['P0', 'P1', 'P2', 'P3'];
const CYCLES = ['15min', '1H', '1D'];
const CHANNELS: Array<{ value: Channel; label: string }> = [
  { value: 'WECOM', label: '企业微信' },
  { value: 'EMAIL', label: '邮件' },
  { value: 'INNER_MSG', label: '站内信' },
];

const form = reactive({
  name: '',
  desc: '',
  level: 'P1' as AlertLevel,
  cycle: '1H',
  hitTimes: 1,
  cumulativeHit: 60,
  silence: 0,
  receivers: [] as string[],
  channels: ['WECOM'] as Channel[],
  /** OR 组，每组内部是 AND */
  groups: [[]] as RuleCondition[][],
});

const indicatorsQuery = useQuery({
  queryKey: computed(() => queryKeys.indicators()),
  queryFn: () => fetchIndicators(scope.value.project),
});
const indicatorOptions = computed(() =>
  (indicatorsQuery.data.value ?? []).map((item) => ({ value: item.id, label: `${item.name}（${item.unit || item.type}）` })),
);

/** 每次打开时按「编辑 or 新建」重置表单，避免带上一次的内容。 */
watch(open, (value) => {
  if (!value) return;
  step.value = 0;
  aiText.value = '';
  if (props.rule) {
    Object.assign(form, {
      name: props.rule.name,
      desc: props.rule.desc,
      level: props.rule.level,
      cycle: props.rule.cycle,
      hitTimes: props.rule.hitTimes,
      cumulativeHit: props.rule.cumulativeHit,
      silence: props.rule.silence,
      receivers: [...props.rule.receivers],
      channels: [...props.rule.channels],
      groups: props.rule.groups.map((group) => group.map((item) => ({ ...item }))),
    });
  } else {
    Object.assign(form, {
      name: '',
      desc: '',
      level: 'P1',
      cycle: '1H',
      hitTimes: 1,
      cumulativeHit: 60,
      silence: 0,
      receivers: [],
      channels: ['WECOM'],
      groups: [[]],
    });
  }
});

function addCondition(groupIndex: number) {
  form.groups[groupIndex].push({
    indicatorId: 0,
    indicatorName: '',
    op: '<',
    threshold: '',
    window: '1D_AVG',
  });
}

function removeCondition(groupIndex: number, conditionIndex: number) {
  form.groups[groupIndex].splice(conditionIndex, 1);
}

function addGroup() {
  form.groups.push([]);
  addCondition(form.groups.length - 1);
}

function removeGroup(groupIndex: number) {
  if (form.groups.length === 1) return;
  form.groups.splice(groupIndex, 1);
}

/** 选中指标时把名称一起写进条件里，服务端与展示都用它，避免只存 id 后到处回查。 */
function onIndicatorChange(condition: RuleCondition) {
  const hit = indicatorOptions.value.find((item) => item.value === condition.indicatorId);
  condition.indicatorName = hit ? hit.label.replace(/（.*）$/, '') : '';
}

const allConditions = computed(() => form.groups.flat());

const stepValid = computed(() => {
  if (step.value === 0) return Boolean(form.name.trim());
  if (step.value === 1) {
    return allConditions.value.length > 0 && allConditions.value.every((item) => item.indicatorId && item.threshold.trim());
  }
  if (step.value === 3) return form.receivers.length > 0 && form.channels.length > 0;
  return true;
});

const testResult = ref<Array<{ condition: RuleCondition; actual: string; hit: boolean }>>([]);
const testing = ref(false);

async function runTest() {
  testing.value = true;
  try {
    testResult.value = await dryRunRule(form.groups);
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    testing.value = false;
  }
}

async function fillByAi() {
  aiLoading.value = true;
  try {
    const draft = await parseRuleDraft(aiText.value);
    form.name = draft.name;
    form.desc = draft.desc;
    form.level = draft.level;
    form.cycle = draft.cycle;
    ElMessage.success('AI 已填充表单，请核对阈值后再保存');
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    aiLoading.value = false;
  }
}

async function submit() {
  submitting.value = true;
  const payload = {
    name: form.name,
    desc: form.desc,
    project: scope.value.project,
    level: form.level,
    cycle: form.cycle,
    groups: form.groups.filter((group) => group.length > 0),
    hitTimes: form.hitTimes,
    cumulativeHit: form.cumulativeHit,
    receivers: form.receivers,
    channels: form.channels,
    silence: form.silence,
  };
  try {
    if (props.rule) {
      await updateRule(props.rule.id, payload);
      ElMessage.success('规则已更新');
    } else {
      await createRule(payload);
      ElMessage.success('规则已创建');
    }
    emit('saved');
    open.value = false;
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    submitting.value = false;
  }
}

function next() {
  if (!stepValid.value) {
    ElMessage.warning(step.value === 0 ? '请先填写规则名称' : '请补齐条件的指标与阈值');
    return;
  }
  if (step.value === 1) runTest();
  step.value = Math.min(3, step.value + 1);
}

function prev() {
  step.value = Math.max(0, step.value - 1);
}
</script>

<template>
  <el-dialog v-model="open" width="880px" align-center :show-close="false" class="wiz">
    <template #header>
      <div class="wh">
        <h2>{{ rule ? '编辑告警规则' : '新建告警规则' }}</h2>
        <el-button @click="open = false">关闭</el-button>
      </div>
    </template>

    <el-steps :active="step" align-center finish-status="success" class="steps">
      <el-step title="基础信息" />
      <el-step title="规则配置" />
      <el-step title="规则测试" />
      <el-step title="发布设置" />
    </el-steps>

    <!-- ---------------- 步骤 1 ---------------- -->
    <div v-show="step === 0" class="pane">
      <div class="ai">
        <div class="ai__hd">AI 智能填充</div>
        <el-input
          v-model="aiText"
          type="textarea"
          :rows="3"
          maxlength="200"
          placeholder="用自然语言描述告警需求，例如：监控 Redis 内存超过 80% 时 P0 告警，每 15 分钟检查一次…"
        />
        <div class="ai__ft">
          <span class="hint">AI 只解析语义并填充下方表单，<b>阈值需人工核对后保存</b>。</span>
          <el-button type="primary" :loading="aiLoading" @click="fillByAi">AI 解析并填充</el-button>
        </div>
      </div>

      <div class="grid2">
        <FilterField label="规则名称" width="100%">
          <el-input v-model="form.name" placeholder="例如：【P0】支付通道DOWN+放款中断" />
        </FilterField>
        <FilterField label="项目" width="100%">
          <el-input :model-value="scope.project" disabled />
        </FilterField>
      </div>

      <FilterField label="规则描述" width="100%">
        <el-input v-model="form.desc" type="textarea" :rows="2" placeholder="说明这条规则要防住什么事故，便于复盘时理解意图" />
      </FilterField>

      <div class="grid3">
        <FilterField label="告警级别" width="100%">
          <el-select v-model="form.level">
            <el-option v-for="level in LEVELS" :key="level" :value="level" :label="level" />
          </el-select>
        </FilterField>
        <FilterField label="评估周期（规则检查频率）" width="100%">
          <el-select v-model="form.cycle">
            <el-option v-for="cycle in CYCLES" :key="cycle" :value="cycle" :label="cycle" />
          </el-select>
        </FilterField>
        <FilterField label="连续命中次数" width="100%">
          <el-input-number v-model="form.hitTimes" :min="1" :max="10" controls-position="right" style="width: 100%" />
        </FilterField>
      </div>
    </div>

    <!-- ---------------- 步骤 2 ---------------- -->
    <div v-show="step === 1" class="pane">
      <div class="note mb">
        组内条件是 <b>AND</b>，组与组之间是 <b>OR</b>。
        例如「通道 DOWN <b>且</b> 放款金额 &lt; 1000」写成一组两个条件，
        能显著降低单指标抖动的误报。
      </div>

      <div v-for="(group, groupIndex) in form.groups" :key="groupIndex" class="gbox">
        <div class="gbox__hd">
          <span class="ordnum">{{ groupIndex + 1 }}</span>
          <span class="strong">条件组 {{ groupIndex + 1 }}</span>
          <el-button text :disabled="form.groups.length === 1" @click="removeGroup(groupIndex)">删除该组</el-button>
        </div>

        <div v-for="(condition, conditionIndex) in group" :key="conditionIndex" class="crow">
          <el-select
            v-model="condition.indicatorId"
            placeholder="选择指标"
            filterable
            class="crow__ind"
            @change="onIndicatorChange(condition)"
          >
            <el-option v-for="item in indicatorOptions" :key="item.value" :value="item.value" :label="item.label" />
          </el-select>
          <el-select v-model="condition.op" class="crow__op">
            <el-option v-for="op in OPS" :key="op" :value="op" :label="op" />
          </el-select>
          <el-input v-model="condition.threshold" class="crow__th" placeholder="阈值，如 90 或 MISSING,TIMEOUT" />
          <el-select v-model="condition.window" class="crow__win">
            <el-option v-for="item in WINDOWS" :key="item.value" :value="item.value" :label="item.label" />
          </el-select>
          <el-button text @click="removeCondition(groupIndex, conditionIndex)">移除</el-button>
        </div>

        <el-button text @click="addCondition(groupIndex)">+ 组内增加条件（AND）</el-button>
      </div>

      <el-button class="mt" @click="addGroup">+ 增加条件组（OR）</el-button>
    </div>

    <!-- ---------------- 步骤 3 ---------------- -->
    <div v-show="step === 2" class="pane">
      <div class="note mb">
        用<b>最近一次真实取值</b>代入条件，确认规则既能命中该命中的、也不会被正常波动误触。
      </div>
      <div class="row mb">
        <el-button :loading="testing" @click="runTest">重新试跑</el-button>
        <span class="hint">试跑不会写入任何数据。</span>
      </div>

      <el-table v-if="testResult.length" :data="testResult" size="small">
        <el-table-column label="条件" min-width="300">
          <template #default="{ row }"><span class="mono">{{ formatCondition(row.condition) }}</span></template>
        </el-table-column>
        <el-table-column label="最近取值" width="140" align="right">
          <template #default="{ row }"><span class="mono">{{ row.actual }}</span></template>
        </el-table-column>
        <el-table-column label="是否命中" width="120">
          <template #default="{ row }">
            <span class="row inline">
              <span class="hit" :class="{ on: row.hit }">{{ row.hit ? '命中' : '未命中' }}</span>
            </span>
          </template>
        </el-table-column>
      </el-table>
      <div v-else class="loading">点击「重新试跑」查看逐条命中情况</div>
    </div>

    <!-- ---------------- 步骤 4 ---------------- -->
    <div v-show="step === 3" class="pane">
      <div class="grid2">
        <FilterField label="通知对象" width="100%">
          <el-select
            v-model="form.receivers"
            multiple
            collapse-tags
            :max-collapse-tags="0"
            collapse-tags-tooltip
            filterable
            placeholder="选择接收人"
          >
            <el-option v-for="name in accounts" :key="name" :value="name" :label="name" />
          </el-select>
        </FilterField>
        <FilterField label="通知通道" width="100%">
          <el-select
            v-model="form.channels"
            multiple
            collapse-tags
            :max-collapse-tags="0"
            collapse-tags-tooltip
          >
            <el-option v-for="item in CHANNELS" :key="item.value" :value="item.value" :label="item.label" />
          </el-select>
        </FilterField>
      </div>

      <div class="grid2">
        <FilterField label="静默期" width="100%">
          <el-select v-model="form.silence">
            <el-option :value="0" label="不静默" />
            <el-option :value="15" label="15 分钟" />
            <el-option :value="60" label="1 小时" />
            <el-option :value="360" label="6 小时" />
            <el-option :value="1440" label="24 小时" />
          </el-select>
        </FilterField>
        <FilterField label="累计命中窗口（分钟）" width="100%">
          <el-input-number v-model="form.cumulativeHit" :min="0" :max="1440" :step="15" controls-position="right" style="width: 100%" />
        </FilterField>
      </div>

      <div class="preview">
        <div class="preview__hd">
          <LevelBadge :level="form.level" />
          <b>{{ form.name || '（未命名规则）' }}</b>
          <span class="hint">周期 {{ form.cycle }} · 连中 {{ form.hitTimes }} 次 · 静默 {{ formatSilence(form.silence) }}</span>
        </div>
        <p class="preview__cond mono">
          {{ allConditions.filter((c) => c.indicatorName).map(formatCondition).join(' AND ') || '（尚未配置条件）' }}
        </p>
        <p class="hint">
          通知：{{ form.receivers.join('、') || '（未选）' }} ·
          {{ form.channels.join('、') || '（未选）' }}
        </p>
      </div>
    </div>

    <template #footer>
      <div class="wf">
        <el-button :disabled="step === 0" @click="prev">上一步</el-button>
        <el-button v-if="step < 3" type="primary" @click="next">下一步</el-button>
        <el-button v-else type="primary" :loading="submitting" @click="submit">
          {{ rule ? '保存修改' : '创建规则' }}
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.wh {
  display: flex;
  align-items: center;
}
.wh h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.wh .el-button {
  margin-left: auto;
}
.steps {
  margin-bottom: var(--s5);
}
.pane {
  min-height: 320px;
}
.grid2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--s3);
  margin-bottom: var(--s3);
}
.grid3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--s3);
  margin-top: var(--s3);
}

.ai {
  padding: var(--s3);
  margin-bottom: var(--s4);
  border: 1px solid var(--pri-line);
  border-radius: var(--r-md);
  background: var(--pri-soft);
}
.ai__hd {
  margin-bottom: var(--s2);
  color: var(--pri-ink);
  font-size: 13px;
  font-weight: 600;
}
.ai__ft {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-top: var(--s2);
}
.ai__ft .hint {
  flex: 1;
  min-width: 0;
}

.gbox {
  padding: var(--s3);
  margin-bottom: var(--s3);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.gbox__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: var(--s3);
}
.gbox__hd .el-button {
  margin-left: auto;
}
.crow {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: var(--s2);
}
.crow__ind {
  flex: 1;
  min-width: 0;
}
.crow__op {
  width: 96px;
}
.crow__th {
  width: 200px;
}
.crow__win {
  width: 112px;
}

.hit {
  padding: 1px 8px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
  color: var(--t2);
  font-size: 12.5px;
  line-height: 18px;
}
.hit.on {
  border-color: var(--red-line);
  background: var(--red-bg);
  color: var(--red);
}

.preview {
  padding: var(--s4);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.preview__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: var(--s2);
}
.preview__hd b {
  font-size: 14px;
}
.preview__cond {
  margin: 0 0 6px;
  padding: 8px 10px;
  background: var(--panel);
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  color: var(--t1);
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.wf {
  display: flex;
  justify-content: flex-end;
  gap: var(--s2);
}
</style>

<style>
.wiz .el-dialog__header {
  padding: var(--s4) var(--s5);
}
.wiz .el-dialog__body {
  padding: 0 var(--s5) var(--s5);
}
</style>
