<script setup lang="ts">
/*
 * PermissionRule 页面：维护工具调用的 ALLOW / ASK / DENY 规则。
 *
 * 规则是 Tool/ToolGroup 资源级配置，不直接绑定 Agent。Agent 详情后续会展示
 * 某个 Agent 的最终权限预览；本页只负责规则本身和目标关系。
 */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  createPermissionRule,
  deletePermissionRule,
  listPermissionRulesPage,
  listToolCatalog,
  listToolGroups,
  savePermissionRule,
} from '@/api/controlplane';
import type {
  ApprovalMode,
  PermissionBehavior,
  PermissionRuleTargetRef,
  PermissionRuleUpsert,
  PermissionRuleView,
  PermissionTargetType,
} from '@/api/controlplane/types';
import { confirmDeleteAction, notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import { formatRelative } from '@/lib/format';
import { queryKeys } from '@/lib/queryKeys';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import DataPager from '@/components/ui/DataPager.vue';
import FieldLabel from '@/components/ui/FieldLabel.vue';
import { useDebounce } from '@/lib/useDebounce';

const queryClient = useQueryClient();

const page = ref(1);
const pageSize = ref(10);
const keywordInput = ref('');
const keyword = useDebounce(keywordInput, 250);
const behaviorFilter = ref<'all' | PermissionBehavior>('all');
const pageQuery = computed(() => ({
  keyword: keyword.value ?? '',
  behavior: behaviorFilter.value === 'all' ? '' : behaviorFilter.value,
  page: page.value,
  size: pageSize.value,
}));
const { data: rulePage, isLoading, error } = useQuery({
  queryKey: ['permission-rules', 'page', pageQuery],
  queryFn: () => listPermissionRulesPage(pageQuery.value),
  placeholderData: (previous) => previous,
});
const { data: tools } = useQuery({
  queryKey: queryKeys.toolCatalog,
  queryFn: listToolCatalog,
});
const { data: toolGroups } = useQuery({
  queryKey: queryKeys.toolGroups,
  queryFn: listToolGroups,
});

const detailOpen = ref(false);
const selectedRule = ref<PermissionRuleView | null>(null);
const list = computed(() => rulePage.value?.items ?? []);
const total = computed(() => rulePage.value?.total ?? 0);
watch([keyword, behaviorFilter], () => {
  page.value = 1;
});

const chips = [
  { key: 'all', label: '全部' },
  { key: 'ALLOW', label: '允许' },
  { key: 'ASK', label: '询问' },
  { key: 'DENY', label: '拒绝' },
];

const visible = list;

const filtered = computed(() => behaviorFilter.value !== 'all' || Boolean(keywordInput.value.trim()));

function resetFilters() {
  keywordInput.value = '';
  behaviorFilter.value = 'all';
}

function behaviorLabel(value: PermissionBehavior): string {
  if (value === 'ALLOW') return '允许';
  if (value === 'ASK') return '需要确认';
  return '拒绝';
}

function behaviorTone(value: PermissionBehavior): 'ok' | 'rw' | 'err' {
  if (value === 'ALLOW') return 'ok';
  if (value === 'ASK') return 'rw';
  return 'err';
}

function approvalModeLabel(value: ApprovalMode | null | undefined): string {
  if (value === 'ADMIN') return '管理员审批';
  return '本人确认';
}

function targetSummary(rule: PermissionRuleView): string {
  const tools = rule.targets.filter((target) => target.targetType === 'TOOL').length;
  const groups = rule.targets.filter((target) => target.targetType === 'TOOL_GROUP').length;
  return [
    tools > 0 ? `${tools} 个工具` : '',
    groups > 0 ? `${groups} 个工具组` : '',
  ].filter(Boolean).join(' · ') || '未绑定目标';
}

function matchSummary(rule: PermissionRuleView): string {
  return rule.ruleContent ? '有参数条件' : '所有调用';
}

function targetTitle(target: PermissionRuleTargetRef): string {
  if (target.targetType === 'TOOL') {
    const tool = tools.value?.find((item) => item.name === target.targetKey);
    return tool?.name || target.targetKey;
  }
  const group = toolGroups.value?.find((item) => item.groupKey === target.targetKey);
  return group?.displayName || target.targetKey;
}

function openDetail(rule: PermissionRuleView) {
  selectedRule.value = rule;
  detailOpen.value = true;
}

// ==================== 编辑 ====================

interface FormState {
  ruleKey: string;
  displayName: string;
  description: string;
  behavior: PermissionBehavior;
  approvalMode: ApprovalMode;
  ruleContent: string;
  enabled: boolean;
  targetType: PermissionTargetType | '';
  targetKeys: string[];
}

function blankForm(): FormState {
  return {
    ruleKey: '',
    displayName: '',
    description: '',
    behavior: 'ASK',
    approvalMode: 'SELF',
    ruleContent: '',
    enabled: true,
    targetType: '',
    targetKeys: [],
  };
}

const dialogOpen = ref(false);
const editingKey = ref<string | null>(null);
const form = ref<FormState>(blankForm());
const formError = ref('');

function openCreate() {
  editingKey.value = null;
  form.value = blankForm();
  formError.value = '';
  dialogOpen.value = true;
}

function openEdit(rule: PermissionRuleView) {
  detailOpen.value = false;
  editingKey.value = rule.ruleKey;
  const toolTargets = rule.targets
    .filter((target) => target.targetType === 'TOOL')
    .map((target) => target.targetKey);
  const groupTargets = rule.targets
    .filter((target) => target.targetType === 'TOOL_GROUP')
    .map((target) => target.targetKey);
  // 一条规则只允许一种目标类型。历史数据若同时含两类，要求用户在这次编辑时重新选一种。
  const targetType: FormState['targetType'] = toolTargets.length > 0 && groupTargets.length === 0
    ? 'TOOL'
    : groupTargets.length > 0 && toolTargets.length === 0
      ? 'TOOL_GROUP'
      : '';
  form.value = {
    ruleKey: rule.ruleKey,
    displayName: rule.displayName,
    description: rule.description ?? '',
    behavior: rule.behavior,
    approvalMode: rule.approvalMode ?? 'SELF',
    ruleContent: targetType === 'TOOL_GROUP' ? '' : rule.ruleContent ?? '',
    enabled: rule.enabled,
    targetType,
    targetKeys: targetType === 'TOOL'
      ? toolTargets
      : targetType === 'TOOL_GROUP'
        ? groupTargets
        : [],
  };
  formError.value = '';
  dialogOpen.value = true;
}

const toolOptions = computed(() =>
  (tools.value ?? []).map((tool) => ({
    value: tool.name,
    label: tool.name,
    note: tool.beanName,
    disabled: false,
  })),
);

const groupOptions = computed(() =>
  (toolGroups.value ?? []).map((group) => ({
    value: group.groupKey,
    label: group.displayName,
    note: `${group.groupKey} · ${group.skillName}`,
    disabled: !group.enabled,
  })),
);

const targetOptions = computed(() => {
  if (form.value.targetType === 'TOOL') return toolOptions.value;
  if (form.value.targetType === 'TOOL_GROUP') return groupOptions.value;
  return [];
});

const targetLabel = computed(() => form.value.targetType === 'TOOL_GROUP' ? '工具组' : '工具');

function changeTargetType(): void {
  form.value.targetKeys = [];
  form.value.ruleContent = '';
}

const fieldInvalid = computed(() => {
  const key = form.value.ruleKey.trim();
  return {
    ruleKey: !key || !/^[A-Za-z0-9_-]{1,128}$/.test(key),
    displayName: !form.value.displayName.trim(),
    targetType: !form.value.targetType,
    targetKeys: Boolean(form.value.targetType) && form.value.targetKeys.length === 0,
    ruleContent: form.value.targetType === 'TOOL_GROUP' && form.value.ruleContent.trim().length > 0,
  };
});

const hasProblems = computed(() => Object.values(fieldInvalid.value).some(Boolean));

function targets(): PermissionRuleTargetRef[] {
  if (!form.value.targetType) return [];
  const targetType = form.value.targetType as PermissionTargetType;
  return form.value.targetKeys.map((targetKey) => ({ targetType, targetKey }));
}

function payload(): PermissionRuleUpsert {
  return {
    ruleKey: form.value.ruleKey.trim(),
    displayName: form.value.displayName.trim(),
    description: form.value.description.trim() || null,
    behavior: form.value.behavior,
    approvalMode: form.value.behavior === 'ASK' ? form.value.approvalMode : null,
    ruleContent: form.value.targetType === 'TOOL'
      ? form.value.ruleContent.trim() || null
      : null,
    enabled: form.value.enabled,
    targets: targets(),
  };
}
const saveMutation = useMutation({
  mutationFn: () => {
    const body = payload();
    return editingKey.value
      ? savePermissionRule(editingKey.value, body)
      : createPermissionRule(body);
  },
  onSuccess: (saved) => {
    dialogOpen.value = false;
    void queryClient.invalidateQueries({ queryKey: queryKeys.permissionRules });
    void queryClient.invalidateQueries({ queryKey: queryKeys.permissionRule(saved.ruleKey) });
    // Agent 的 PermissionContext 已由后端自动重载；同步失效列表、详情和权限预览缓存。
    void queryClient.invalidateQueries({ queryKey: queryKeys.agents });
    notifySuccess(editingKey.value ? '权限规则已保存' : '权限规则已创建');
  },
  onError: (err) => {
    formError.value = err instanceof Error ? err.message : String(err);
    notifyFailure(err, '保存权限规则失败');
  },
});

const deleteMutation = useMutation({
  mutationFn: (ruleKey: string) => deletePermissionRule(ruleKey),
  onSuccess: () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.permissionRules });
    void queryClient.invalidateQueries({ queryKey: queryKeys.agents });
    notifySuccess('权限规则已删除');
  },
  onError: (err) => notifyFailure(err, '删除权限规则失败'),
});

async function confirmDelete(rule: PermissionRuleView) {
  const ok = await confirmDeleteAction({
    entity: '权限规则',
    name: rule.displayName,
    detail: '绑定目标关系会一并删除。',
  });
  if (!ok) return;
  deleteMutation.mutate(rule.ruleKey);
}
</script>

<template>
  <PageHeader
    title="权限规则"
    subtitle="管理工具调用的允许、询问与拒绝策略。"
  >
    <template #actions>
      <el-button type="primary" @click="openCreate">+ 新建规则</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total, noun: '条权限规则' }">
    <template #chips>
      <FilterChips v-model="behaviorFilter" :items="chips" label="决策行为" />
    </template>
    <FilterField label="关键字" width="300px">
      <el-input v-model="keywordInput" placeholder="规则名 / 目标 / rule-content" clearable />
    </FilterField>
    <template #actions>
      <el-button :disabled="!filtered" @click="resetFilters">重置</el-button>
    </template>
  </FilterBar>

  <TableCard :loading="isLoading">
    <EmptyState v-if="error" title="读不到权限规则" :hint="(error as Error).message" />
    <EmptyState
      v-else-if="visible.length === 0"
      :title="total === 0 && !filtered ? '还没有权限规则' : '没有符合条件的权限规则'"
    >
      <template #action>
        <el-button v-if="total === 0 && !filtered" type="primary" @click="openCreate">+ 新建规则</el-button>
        <el-button v-else @click="resetFilters">重置筛选</el-button>
      </template>
    </EmptyState>
    <el-table v-else :data="visible" row-key="ruleKey" @row-click="openDetail">
      <el-table-column label="规则" min-width="260">
        <template #default="{ row }">
          <div class="rule-name">
            <b>{{ row.displayName }}</b>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="行为" width="100">
        <template #default="{ row }">
          <AppBadge :variant="behaviorTone(row.behavior)">
            {{ behaviorLabel(row.behavior) }}
          </AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="确认人" width="130">
        <template #default="{ row }">
          <span>{{ row.behavior === 'ASK' ? approvalModeLabel(row.approvalMode) : '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="关联目标" width="180">
        <template #default="{ row }">
          <button
            type="button"
            class="meta-summary"
            :aria-label="`查看规则 ${row.displayName} 的关联目标`"
            @click.stop="openDetail(row)"
          >
            <span>{{ targetSummary(row) }}</span>
          </button>
        </template>
      </el-table-column>
      <el-table-column label="调用范围" width="120">
        <template #default="{ row }">
          <span>{{ matchSummary(row) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <AppBadge :variant="row.enabled ? 'ok' : 'off'">
            {{ row.enabled ? '启用' : '停用' }}
          </AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="最近修改" width="110">
        <template #default="{ row }">
          <span class="muted">{{ formatRelative(row.updatedAtMs) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="180" align="right">
        <template #default="{ row }">
          <el-button text size="small" @click.stop="openDetail(row)">详情</el-button>
          <el-button text size="small" @click.stop="openEdit(row)">编辑</el-button>
          <el-button text size="small" type="danger" @click.stop="confirmDelete(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>

  <DataPager
    v-if="!isLoading && !error && total > 0"
    v-model:page="page"
    v-model:page-size="pageSize"
    :total="total"
  />

  <el-drawer v-model="detailOpen" size="640px" :with-header="false" destroy-on-close>
    <div v-if="selectedRule" class="rule-detail">
      <header class="dw__hd">
        <div class="dw__ttl">
          <div class="rule-detail__title">
            <h2>{{ selectedRule.displayName }}</h2>
          </div>
          <AppBadge :variant="behaviorTone(selectedRule.behavior)">
            {{ behaviorLabel(selectedRule.behavior) }}
          </AppBadge>
          <AppBadge :variant="selectedRule.enabled ? 'ok' : 'off'">
            {{ selectedRule.enabled ? '启用' : '停用' }}
          </AppBadge>
        </div>
        <el-button @click="detailOpen = false">关闭</el-button>
      </header>

      <div class="dw__bd">
        <section class="detail-section">
          <div class="detail-section__hd">
            <h3>关联目标</h3>
            <span class="hint">{{ selectedRule.targets.length }} 项</span>
          </div>
          <div class="target-list">
            <div
              v-for="target in selectedRule.targets"
              :key="`${target.targetType}:${target.targetKey}`"
              class="target-row"
            >
              <AppBadge :variant="target.targetType === 'TOOL' ? 'react' : 'managed'">
                {{ target.targetType === 'TOOL' ? '工具' : '工具组' }}
              </AppBadge>
              <span class="mono">{{ targetTitle(target) }}</span>
            </div>
          </div>
        </section>

        <section class="detail-section">
          <div class="detail-section__hd">
            <h3>调用范围</h3>
            <AppBadge :variant="selectedRule.ruleContent ? 'wait' : 'off'">
              {{ matchSummary(selectedRule) }}
            </AppBadge>
          </div>
          <pre v-if="selectedRule.ruleContent" class="rule-content">{{ selectedRule.ruleContent }}</pre>
          <p v-else class="hint">该规则匹配目标的所有调用，不限制参数内容。</p>
        </section>

        <section class="detail-section">
          <div class="detail-section__hd">
            <h3>确认人</h3>
          </div>
          <AppBadge :variant="selectedRule.approvalMode === 'ADMIN' ? 'err' : 'rw'">
            {{ selectedRule.behavior === 'ASK'
              ? approvalModeLabel(selectedRule.approvalMode)
              : '不适用' }}
          </AppBadge>
        </section>

        <section class="detail-section">
          <div class="detail-section__hd"><h3>规则说明</h3></div>
          <p>{{ selectedRule.description || '没有填写规则说明。' }}</p>
          <p class="hint">最近修改：{{ formatRelative(selectedRule.updatedAtMs) }}</p>
        </section>
      </div>
    </div>
  </el-drawer>

  <el-dialog
    v-model="dialogOpen"
    :title="editingKey ? '编辑权限规则' : '新建权限规则'"
    width="min(780px, calc(100vw - 32px))"
    destroy-on-close
    :close-on-click-modal="false"
  >
    <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    <el-form label-position="top" @submit.prevent>
      <div class="form-2col" :class="{ 'form-2col--single': Boolean(editingKey) }">
        <el-form-item v-if="!editingKey" required :class="{ 'is-error': fieldInvalid.ruleKey }">
          <template #label>
            <FieldLabel label="规则标识" help="规则引用的稳定系统标识，创建后不可修改。" />
          </template>
          <el-input
            v-model="form.ruleKey"
            class="mono"
            placeholder="例如 deny-prod-delete"
            :disabled="Boolean(editingKey)"
          />
        </el-form-item>
        <el-form-item required :class="{ 'is-error': fieldInvalid.displayName }">
          <template #label>
            <FieldLabel label="展示名" help="在权限规则列表和智能体权限预览中展示的名称。" />
          </template>
          <el-input v-model="form.displayName" placeholder="例如 禁止生产环境删除" />
        </el-form-item>
      </div>

      <el-form-item>
        <template #label>
          <FieldLabel label="说明" help="说明规则用途、影响范围和风险，便于后续审计和维护。" />
        </template>
        <el-input
          v-model="form.description"
          type="textarea"
          :rows="2"
          resize="vertical"
          placeholder="说明规则用途、影响范围和风险"
        />
      </el-form-item>

      <div class="form-2col">
        <el-form-item required>
          <template #label>
            <FieldLabel
              label="决策行为"
              help="规则命中时允许调用、要求人工确认，或直接拒绝调用。"
            />
          </template>
          <el-select v-model="form.behavior" style="width: 100%">
            <el-option label="允许" value="ALLOW" />
            <el-option label="需要确认" value="ASK" />
            <el-option label="拒绝" value="DENY" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.behavior === 'ASK'" required>
          <template #label>
            <FieldLabel
              label="确认人"
              help="本人确认允许申请人自行处理；管理员审批只能由具备 approval:review 的用户处理。"
            />
          </template>
          <el-select v-model="form.approvalMode" style="width: 100%">
            <el-option label="本人确认" value="SELF" />
            <el-option label="管理员审批" value="ADMIN" />
          </el-select>
        </el-form-item>
        <el-form-item>
          <template #label>
            <FieldLabel label="启用规则" help="停用后规则保留但不再参与工具调用决策。" />
          </template>
          <el-switch v-model="form.enabled" active-text="启用" inactive-text="停用" />
        </el-form-item>
      </div>

      <el-form-item required :class="{ 'is-error': fieldInvalid.targetType }">
        <template #label>
          <FieldLabel
            label="绑定类型"
            help="先选择规则作用于具体工具，还是作用于一个工具组；同一条规则不能混选两类目标。"
          />
        </template>
        <el-radio-group v-model="form.targetType" @change="changeTargetType">
          <el-radio-button value="TOOL">工具</el-radio-button>
          <el-radio-button value="TOOL_GROUP">工具组</el-radio-button>
        </el-radio-group>
      </el-form-item>

      <el-form-item required :class="{ 'is-error': fieldInvalid.targetKeys }">
        <template #label>
          <FieldLabel
            :label="`绑定${targetLabel}`"
            :help="form.targetType === 'TOOL_GROUP'
              ? '选择需要应用这条规则的工具组；规则会作用于组内全部成员。'
              : '选择需要应用这条规则的具体工具。'"
          />
        </template>
        <el-select
          v-model="form.targetKeys"
          multiple
          collapse-tags
          :max-collapse-tags="0"
          collapse-tags-tooltip
          filterable
          clearable
          :disabled="!form.targetType"
          :placeholder="form.targetType ? `选择一个或多个${targetLabel}` : '请先选择绑定类型'"
          style="width: 100%"
        >
          <el-option
            v-for="item in targetOptions"
            :key="item.value"
            :label="item.label"
            :value="item.value"
            :disabled="item.disabled"
          />
        </el-select>
      </el-form-item>

      <el-form-item :class="{ 'is-error': fieldInvalid.ruleContent }">
        <template #label>
          <FieldLabel
            label="参数匹配条件"
            help="留空表示匹配目标工具的全部调用；填写后仅在工具参数满足条件时命中。该条件只能用于具体工具。"
          />
        </template>
        <el-input
          v-model="form.ruleContent"
          type="textarea"
          :rows="4"
          resize="vertical"
          :disabled="form.targetType !== 'TOOL'"
          placeholder="留空表示匹配该目标的全部调用"
        />
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="dialogOpen = false">取消</el-button>
      <el-button
        type="primary"
        :loading="saveMutation.isPending.value"
        :disabled="hasProblems"
        @click="saveMutation.mutate()"
      >
        {{ editingKey ? '保存' : '创建' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
:deep(.el-table__body tr) {
  cursor: pointer;
}
.rule-name {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.rule-name b {
  color: var(--t1);
  font-size: 14px;
  font-weight: 600;
}
.rule-detail {
  height: 100%;
}
.rule-detail__title {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.rule-detail__title h2 {
  margin: 0;
  font-size: 17px;
}
.detail-section {
  padding-top: var(--s4);
  margin-top: var(--s4);
  border-top: 1px solid var(--bd-soft);
}
.detail-section:first-child {
  padding-top: 0;
  margin-top: 0;
  border-top: 0;
}
.detail-section__hd {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-bottom: var(--s3);
}
.detail-section__hd h3 {
  margin: 0;
}
.detail-section__hd .hint {
  margin-left: auto;
}
.target-list {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
}
.target-row {
  display: flex;
  align-items: center;
  gap: var(--s3);
  min-width: 0;
  padding: 9px 10px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
}
.target-row .mono {
  min-width: 0;
  overflow-wrap: anywhere;
}
.rule-content {
  margin: 0;
  padding: var(--s3);
  max-height: 280px;
  overflow: auto;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  background: var(--panel-sunken);
  color: var(--t1);
  font: 12.5px/1.7 var(--mono);
  white-space: pre-wrap;
}
.form-2col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 var(--s4);
}
.form-2col--single {
  grid-template-columns: minmax(0, 1fr);
}
.field-help {
  margin-top: 5px;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.5;
}
.option-row {
  display: flex;
  align-items: center;
  gap: var(--s2);
  min-width: 0;
}
.option-note {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.form-error {
  margin: 0 0 var(--s4);
  padding: 10px 12px 10px 30px;
  border: 1px solid color-mix(in srgb, var(--red) 35%, var(--bd));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--red) 6%, var(--panel));
  color: var(--red);
  font-size: 13px;
  line-height: 1.7;
}
@media (max-width: 900px) {
  .form-2col {
    grid-template-columns: 1fr;
  }
}
</style>
