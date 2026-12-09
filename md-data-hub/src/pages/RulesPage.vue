<script setup lang="ts">
/*
 * 规则管理：告警规则的列表、启停、编辑与删除。
 *
 * 规则页只提供「开关 + 编辑 + 删除」三个动作，新建/修改一律走四步向导
 * （RuleWizardDialog）—— 一条规则有 9 个参数，直接在表格里编辑会绕过
 * 「连中次数 / 静默期」这两步，那两步恰恰是压告警风暴的关键。
 */
import { computed, ref } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import { deleteRule, fetchRules, toggleRule } from '@/api/rules';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { conditionIndicatorNames, formatConditionGroups } from '@/lib/condition';
import { formatRelative, formatSilence } from '@/lib/format';
import { CHANNEL_TEXT } from '@/lib/reports';
import { usePerms } from '@/app/usePerms';
import type { AlertLevel, Channel, Rule } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import LevelBadge from '@/components/ui/LevelBadge.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import RuleWizardDialog from '@/components/RuleWizardDialog.vue';

const queryClient = useQueryClient();
const { accounts, can } = usePerms();
const editable = computed(() => can('alert.config'));

const { data, isLoading } = useQuery({
  queryKey: computed(() => queryKeys.rules()),
  queryFn: () => fetchRules(scope.value.project),
});

const list = computed(() => data.value ?? []);

/* ---------------- 筛选 ---------------- */
const level = ref<'all' | AlertLevel>('all');
const enabled = ref<'all' | 'on' | 'off'>('all');
const channel = ref<'all' | Channel>('all');
const keyword = ref('');

const levelChips = computed(() => [
  { key: 'all', label: '全部级别', count: list.value.length },
  ...(['P0', 'P1', 'P2', 'P3'] as AlertLevel[]).map((item) => ({
    key: item,
    label: item,
    count: list.value.filter((rule) => rule.level === item).length,
  })),
]);

const visible = computed(() => {
  const text = keyword.value.trim().toLowerCase();
  return list.value.filter((rule) => {
    if (level.value !== 'all' && rule.level !== level.value) return false;
    if (enabled.value === 'on' && !rule.enabled) return false;
    if (enabled.value === 'off' && rule.enabled) return false;
    if (channel.value !== 'all' && !rule.channels.includes(channel.value)) return false;
    if (!text) return true;
    const haystack = `${rule.name} ${rule.desc} ${conditionIndicatorNames(rule.groups).join(' ')}`;
    return haystack.toLowerCase().includes(text);
  });
});

const isFiltered = computed(
  () => Boolean(keyword.value || level.value !== 'all' || enabled.value !== 'all' || channel.value !== 'all'),
);

function reset() {
  level.value = 'all';
  enabled.value = 'all';
  channel.value = 'all';
  keyword.value = '';
}

/* ---------------- 启停 ---------------- */
/*
 * 启停用 mutation 的 variables 记住「哪一行在转」，只让该行的开关进 loading。
 * 用全局 pending 状态的话，点一个开关会让整表 20 个开关一起变灰。
 */
const togglingId = ref<number | null>(null);

const toggleMutation = useMutation({
  mutationFn: ({ id, value }: { id: number; value: boolean }) => toggleRule(id, value),
  onMutate: ({ id }) => {
    togglingId.value = id;
  },
  onSuccess: (rule) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.rules() });
    // 规则一变，监控面板的卡片和汇总都要跟着重算
    queryClient.invalidateQueries({ queryKey: queryKeys.monitor() });
    ElMessage.success(`规则「${rule.name}」已${rule.enabled ? '启用' : '停用'}`);
  },
  onError: (error: Error) => ElMessage.error(error.message),
  onSettled: () => {
    togglingId.value = null;
  },
});

function onToggle(rule: Rule, value: boolean) {
  toggleMutation.mutate({ id: rule.id, value });
}

/* ---------------- 删除 ---------------- */
const removeMutation = useMutation({
  mutationFn: (id: number) => deleteRule(id),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.rules() });
    queryClient.invalidateQueries({ queryKey: queryKeys.monitor() });
    ElMessage.success('规则已删除');
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

async function remove(rule: Rule) {
  try {
    await ElMessageBox.confirm(
      `删除后该规则不再评估，「${rule.name}」已产生的历史告警会保留。`,
      `删除规则 #${rule.id}`,
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    );
    removeMutation.mutate(rule.id);
  } catch {
    // 用户取消
  }
}

/* ---------------- 向导 ---------------- */
const wizardOpen = ref(false);
const editing = ref<Rule | null>(null);

/*
 * el-table 的插槽 row 是 any，模板里 CHANNEL_TEXT[row.channels[i]] 会命中 TS7053
 * （用 any 下标 Record 是隐式 any）。收口成有类型的取值函数。
 */
const channelText = (item: Channel) => CHANNEL_TEXT[item];

function create() {
  editing.value = null;
  wizardOpen.value = true;
}

function edit(rule: Rule) {
  editing.value = rule;
  wizardOpen.value = true;
}

function onSaved() {
  queryClient.invalidateQueries({ queryKey: queryKeys.rules() });
  queryClient.invalidateQueries({ queryKey: queryKeys.monitor() });
}

const CHANNELS: Array<{ value: 'all' | Channel; label: string }> = [
  { value: 'all', label: '全部渠道' },
  { value: 'WECOM', label: CHANNEL_TEXT.WECOM },
  { value: 'EMAIL', label: CHANNEL_TEXT.EMAIL },
  { value: 'INNER_MSG', label: CHANNEL_TEXT.INNER_MSG },
];

/** 触发器文案：24 小时内触发过才算「活跃」，更早的只显示相对时间。 */
function triggerTone(rule: Rule): 'err' | 'wait' {
  if (!rule.lastTriggerAt) return 'wait';
  return Date.now() - Date.parse(rule.lastTriggerAt) < 86_400_000 ? 'err' : 'wait';
}
</script>

<template>
  <PageHeader
    title="规则管理"
    subtitle="配置告警触发条件与抑制策略。"
  >
    <template #actions>
      <el-button :disabled="!editable" type="primary" @click="create">新建规则</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total: list.length, noun: '条规则' }">
    <template #chips>
      <FilterChips v-model="level" :items="levelChips" label="风险级别" />
    </template>

    <FilterField label="关键字" width="240px">
      <el-input v-model="keyword" clearable placeholder="规则名 / 描述 / 指标名" />
    </FilterField>
    <FilterField label="启用状态" width="130px">
      <el-select v-model="enabled">
        <el-option label="全部" value="all" />
        <el-option label="已启用" value="on" />
        <el-option label="已停用" value="off" />
      </el-select>
    </FilterField>
    <FilterField label="通知渠道" width="140px">
      <el-select v-model="channel">
        <el-option v-for="item in CHANNELS" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
    </FilterField>

    <template #actions>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
    </template>
  </FilterBar>

  <TableCard title="规则清单" :count="visible.length" :loading="isLoading">
    <EmptyState
      v-if="visible.length === 0"
      inset
      title="没有符合条件的规则"
      hint="换个级别或关键字再看；如果这个项目还没有规则，可以从右上角新建一条。"
    >
      <template #action>
        <el-button :disabled="!editable" type="primary" @click="create">新建规则</el-button>
      </template>
    </EmptyState>

    <el-table v-else :data="visible" :row-class-name="() => 'r-row'">
      <!--
        不单独占一列放 ID：规则靠名字被引用，ID 只在这一行的次要信息里出现。
        省下的 72px 让「条件表达式」这种长文案列有地方。
      -->
      <el-table-column label="规则" min-width="230">
        <template #default="{ row }">
          <div class="strong">{{ row.name }}</div>
          <div class="cell-sub ellip">
            <span class="mono">#{{ row.id }}</span> · {{ row.desc }}
          </div>
        </template>
      </el-table-column>

      <el-table-column label="级别" width="80">
        <template #default="{ row }"><LevelBadge :level="row.level" compact /></template>
      </el-table-column>

      <el-table-column label="条件表达式" min-width="300">
        <template #default="{ row }">
          <div class="cond">{{ formatConditionGroups(row.groups) }}</div>
          <div class="cell-sub">
            {{ conditionIndicatorNames(row.groups).length }} 个指标
          </div>
        </template>
      </el-table-column>

      <el-table-column label="评估" width="128">
        <template #default="{ row }">
          <div class="row inline">
            <span class="tag-chip">{{ row.cycle }}</span>
            <span v-if="row.hitTimes > 1" class="hint">连中 {{ row.hitTimes }} 次</span>
          </div>
          <div class="cell-sub">
            累计 {{ row.cumulativeHit > 0 ? `${row.cumulativeHit} 分钟` : '不累计' }}
          </div>
        </template>
      </el-table-column>

      <!--
        渠道和接收人合成一列：两者回答的是同一个问题「这条告警会怎么通知到谁」，
        拆成两列会让每一列都只剩一半信息，而且总宽超出内容区。
      -->
      <el-table-column label="通知对象" min-width="210">
        <template #default="{ row }">
          <el-popover placement="left" :width="340" trigger="click">
            <template #reference>
              <button type="button" class="meta-summary">
                <span>{{ row.channels.length }} 个渠道 · {{ row.receivers.length }} 个接收人</span>
              </button>
            </template>
            <div class="notify-pop">
              <section>
                <b>通知渠道</b>
                <div class="chips">
                  <span
                    v-for="item in row.channels"
                    :key="item"
                    class="tag-chip"
                  >
                    {{ channelText(item) }}
                  </span>
                </div>
              </section>
              <section>
                <b>接收人</b>
                <p>{{ row.receivers.join('、') || '—' }}</p>
              </section>
              <p class="cell-sub">静默 {{ formatSilence(row.silence) }}</p>
            </div>
          </el-popover>
        </template>
      </el-table-column>

      <el-table-column label="最近触发" width="122">
        <template #default="{ row }">
          <span class="row inline" :class="{ dim: !row.lastTriggerAt }">
            <StatusDot :tone="triggerTone(row)" :pulse="triggerTone(row) === 'err'" />
            {{ formatRelative(row.lastTriggerAt) }}
          </span>
        </template>
      </el-table-column>

      <el-table-column label="启用" width="72">
        <template #default="{ row }">
          <el-switch
            :model-value="row.enabled"
            :disabled="!editable || togglingId === row.id"
            @update:model-value="(v: any) => onToggle(row, Boolean(v))"
          />
        </template>
      </el-table-column>

      <el-table-column label="操作" width="120" fixed="right">
        <template #default="{ row }">
          <div class="ops">
            <el-button text :disabled="!editable" @click="edit(row)">编辑</el-button>
            <el-button text class="danger" :disabled="!editable" @click="remove(row)">删除</el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <template #footer>
      停用的规则不再评估，但会保留在列表里；历史告警与已生成的报表不受影响。
    </template>
  </TableCard>

  <RuleWizardDialog
    v-model="wizardOpen"
    :rule="editing"
    :accounts="accounts.map((item) => item.login)"
    @saved="onSaved"
  />
</template>

<style scoped>
.cell-sub {
  color: var(--t3);
  font-size: 12px;
  line-height: 1.5;
}
/* 条件表达式是整句话，留两行高度让 AND/OR 的连接词尽量露出来 */
.cond {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.5;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s1);
  margin-top: 5px;
}
.chips > * {
  font-size: 11.5px;
  line-height: 16px;
  padding: 0 5px;
}
.ellip {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dim {
  color: var(--t3);
}
.ops {
  display: flex;
  align-items: center;
  gap: 2px;
}
.ops .danger {
  color: var(--red);
}
.notify-pop {
  display: grid;
  gap: var(--s3);
}
.notify-pop section {
  display: grid;
  gap: var(--s2);
}
.notify-pop p {
  margin: 0;
  color: var(--t2);
  line-height: 1.65;
}
</style>
