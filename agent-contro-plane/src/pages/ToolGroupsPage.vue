<script setup lang="ts">
/*
 * 工具组页面：把一组 Spring 工具作为可复用能力绑定给 Agent。
 *
 * <p>工具组页面只负责组本身与组成员，不维护 Agent 绑定。Agent 可以直接挂工具，
 * 也可以在 Agent 新建/详情页选择工具组；装配时两条入口取并集。
 */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  createToolGroup,
  deleteToolGroup,
  listPermissionRules,
  listSkills,
  listToolCatalog,
  listToolGroupsPage,
  saveToolGroup,
} from '@/api/controlplane';
import type { PermissionRuleView, ToolGroupUpsert, ToolGroupView } from '@/api/controlplane/types';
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
const state = ref<'all' | 'enabled' | 'disabled'>('all');
const pageQuery = computed(() => ({
  keyword: keyword.value ?? '',
  enabled: state.value === 'enabled' ? true : state.value === 'disabled' ? false : undefined,
  page: page.value,
  size: pageSize.value,
}));
const { data: groupPage, isLoading, error } = useQuery({
  queryKey: ['tool-groups', 'page', pageQuery],
  queryFn: () => listToolGroupsPage(pageQuery.value),
  placeholderData: (previous) => previous,
});

const { data: tools } = useQuery({
  queryKey: queryKeys.toolCatalog,
  queryFn: listToolCatalog,
});

const { data: skills } = useQuery({
  queryKey: queryKeys.skills,
  queryFn: listSkills,
});
const { data: permissionRules } = useQuery({
  queryKey: queryKeys.permissionRules,
  queryFn: listPermissionRules,
});

const list = computed(() => groupPage.value?.items ?? []);
const total = computed(() => groupPage.value?.total ?? 0);
watch([keyword, state], () => {
  page.value = 1;
});

const chips = [
  { key: 'all', label: '全部' },
  { key: 'enabled', label: '启用' },
  { key: 'disabled', label: '停用' },
];

const visible = list;

const filtered = computed(() => state.value !== 'all' || keywordInput.value.trim().length > 0);

function resetFilters() {
  keywordInput.value = '';
  state.value = 'all';
}

// ==================== 编辑 ====================

interface FormState {
  groupKey: string;
  displayName: string;
  description: string;
  skillName: string;
  enabled: boolean;
  toolBeanNames: string[];
}

function blankForm(): FormState {
  return {
    groupKey: '',
    displayName: '',
    description: '',
    skillName: '',
    enabled: true,
    toolBeanNames: [],
  };
}

const dialogOpen = ref(false);
const editingKey = ref<string | null>(null);
const form = ref<FormState>(blankForm());
const formError = ref('');
const detailOpen = ref(false);
const detailGroup = ref<ToolGroupView | null>(null);

function openCreate() {
  editingKey.value = null;
  form.value = blankForm();
  formError.value = '';
  dialogOpen.value = true;
}

function openEdit(row: ToolGroupView) {
  editingKey.value = row.groupKey;
  form.value = {
    groupKey: row.groupKey,
    displayName: row.displayName,
    description: row.description ?? '',
    skillName: row.skillName,
    enabled: row.enabled,
    toolBeanNames: row.tools.map((tool) => tool.beanName),
  };
  formError.value = '';
  dialogOpen.value = true;
}

function openDetail(row: ToolGroupView) {
  detailGroup.value = row;
  detailOpen.value = true;
}

const toolOptions = computed(() =>
  (tools.value ?? []).map((tool) => ({
    value: tool.beanName,
    label: tool.name,
    description: tool.description?.trim() || '',
  })),
);

const skillOptions = computed(() =>
  [...(skills.value ?? [])]
    .filter((skill) => skill.enabled !== false)
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .map((skill) => ({
      value: skill.skillName,
      label: skill.displayName,
      note: skill.skillName,
    })),
);

const problems = computed(() => {
  const result: string[] = [];
  const key = form.value.groupKey.trim();
  if (!key) result.push('工具组标识不能为空');
  else if (!/^[A-Za-z0-9_-]{1,128}$/.test(key)) {
    result.push('工具组标识只允许字母、数字、下划线、连字符，最长 128 位');
  }
  if (!form.value.displayName.trim()) result.push('展示名不能为空');
  if (!form.value.skillName) result.push('必须绑定一个 Skill');
  if (form.value.toolBeanNames.length === 0) result.push('至少选择一个工具');
  return result;
});

/** 哪个字段缺了就标红哪个，底部不再堆缺失项列表。 */
const fieldInvalid = computed(() => {
  const key = form.value.groupKey.trim();
  return {
    groupKey: !editingKey.value && (!key || !/^[A-Za-z0-9_-]{1,128}$/.test(key)),
    displayName: !form.value.displayName.trim(),
    skillName: !form.value.skillName,
    toolBeanNames: form.value.toolBeanNames.length === 0,
  };
});
function payload(): ToolGroupUpsert {
  return {
    groupKey: form.value.groupKey.trim(),
    displayName: form.value.displayName.trim(),
    description: form.value.description.trim() || null,
    skillName: form.value.skillName,
    enabled: form.value.enabled,
    toolBeanNames: [...form.value.toolBeanNames],
  };
}

const saveMutation = useMutation({
  mutationFn: () => {
    const body = payload();
    return editingKey.value
      ? saveToolGroup(editingKey.value, body)
      : createToolGroup(body);
  },
  onSuccess: (saved) => {
    dialogOpen.value = false;
    void queryClient.invalidateQueries({ queryKey: queryKeys.toolGroups });
    void queryClient.invalidateQueries({ queryKey: queryKeys.toolGroup(saved.groupKey) });
    notifySuccess(editingKey.value ? '工具组已保存' : '工具组已创建', '重载已绑定该组的 Agent 后生效');
  },
  onError: (err) => {
    formError.value = err instanceof Error ? err.message : String(err);
    notifyFailure(err, '保存工具组失败');
  },
});

const deleteMutation = useMutation({
  mutationFn: (groupKey: string) => deleteToolGroup(groupKey),
  onSuccess: () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.toolGroups });
    notifySuccess('工具组已删除');
  },
  onError: (err) => notifyFailure(err, '删除工具组失败'),
});

async function confirmDelete(row: ToolGroupView) {
  const ok = await confirmDeleteAction({
    entity: '工具组',
    name: row.displayName,
    detail: '组内工具与 Agent 绑定关系会一起删除，工具本身不受影响。',
  });
  if (!ok) return;
  deleteMutation.mutate(row.groupKey);
}

// ==================== 影响规则（只读） ====================

interface ImpactedRule {
  rule: PermissionRuleView;
  source: string;
}

function affectedRulesOfGroup(group: ToolGroupView): ImpactedRule[] {
  const memberToolNames = new Set(group.tools.map((tool) => tool.toolName));
  const result: ImpactedRule[] = [];
  for (const rule of permissionRules.value ?? []) {
    const groupTarget = rule.targets.some(
      (target) => target.targetType === 'TOOL_GROUP' && target.targetKey === group.groupKey,
    );
    const memberTargets = rule.targets
      .filter((target) => target.targetType === 'TOOL' && memberToolNames.has(target.targetKey))
      .map((target) => target.targetKey);
    if (!groupTarget && memberTargets.length === 0) continue;
    const sources: string[] = [];
    if (groupTarget) sources.push('工具组级规则');
    if (memberTargets.length > 0) sources.push(`成员工具：${memberTargets.join('、')}`);
    result.push({ rule, source: sources.join('；') });
  }
  return result;
}

function ruleBehaviorLabel(rule: PermissionRuleView): string {
  if (rule.behavior === 'ALLOW') return '允许';
  if (rule.behavior === 'ASK') return '需要确认';
  return '拒绝';
}

function ruleBehaviorTone(rule: PermissionRuleView): 'ok' | 'rw' | 'err' {
  if (rule.behavior === 'ALLOW') return 'ok';
  if (rule.behavior === 'ASK') return 'rw';
  return 'err';
}

const ruleImpactOpen = ref(false);
const ruleImpactGroup = ref<ToolGroupView | null>(null);

function openRuleImpact(group: ToolGroupView) {
  ruleImpactGroup.value = group;
  ruleImpactOpen.value = true;
}

function skillLabel(skillName: string): string {
  return skills.value?.find((skill) => skill.skillName === skillName)?.displayName || skillName;
}
</script>

<template>
  <PageHeader
    title="工具组"
    subtitle="将常用工具组织为可复用的工具组。"
  >
    <template #actions>
      <el-button type="primary" @click="openCreate">+ 新建工具组</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total, noun: '个工具组' }">
    <template #chips>
      <FilterChips v-model="state" :items="chips" label="状态" />
    </template>
    <FilterField label="关键字" width="300px">
      <el-input v-model="keywordInput" placeholder="组名、工具或 Agent" clearable />
    </FilterField>
    <template #actions>
      <el-button :disabled="!filtered" @click="resetFilters">重置</el-button>
    </template>
  </FilterBar>

  <TableCard :loading="isLoading">
    <EmptyState v-if="error" title="读不到工具组" :hint="(error as Error).message" />
    <EmptyState
      v-else-if="visible.length === 0"
      :title="total === 0 && !filtered ? '还没有工具组' : '没有符合条件的工具组'"
    >
      <template #action>
        <el-button v-if="total === 0 && !filtered" type="primary" @click="openCreate">+ 新建工具组</el-button>
        <el-button v-else @click="resetFilters">重置筛选</el-button>
      </template>
    </EmptyState>
    <el-table v-else :data="visible" row-key="groupKey">
      <el-table-column label="工具组" min-width="260">
        <template #default="{ row }">
          <div class="group-name">
            <b>{{ row.displayName }}</b>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="工具数" width="100">
        <template #default="{ row }">
          <button
            type="button"
            class="meta-summary"
            :aria-label="`查看工具组 ${row.displayName} 的工具`"
            @click="openDetail(row)"
          >
            <span>{{ row.tools.length }} 个工具</span>
          </button>
        </template>
      </el-table-column>
      <el-table-column label="激活 Skill" width="120">
        <template #default="{ row }">
          <button
            type="button"
            class="meta-summary"
            :aria-label="`查看工具组 ${row.displayName} 的激活 Skill`"
            @click="openDetail(row)"
          >
            <span>{{ row.skillName ? '1 个 Skill' : '未绑定' }}</span>
          </button>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <AppBadge :variant="row.enabled ? 'ok' : 'off'">
            {{ row.enabled ? '启用' : '停用' }}
          </AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="影响规则" width="100" align="center">
        <template #default="{ row }">
          <button
            type="button"
            class="rule-count"
            :aria-label="`查看 ${row.displayName} 的影响规则`"
            @click="openRuleImpact(row)"
          >
            {{ affectedRulesOfGroup(row).length }}
          </button>
        </template>
      </el-table-column>
      <el-table-column label="最近修改" width="110">
        <template #default="{ row }">
          <span class="muted">{{ formatRelative(row.updatedAtMs) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="220" align="right">
        <template #default="{ row }">
          <el-button text size="small" @click="openDetail(row)">详情</el-button>
          <el-button text size="small" @click="openEdit(row)">编辑</el-button>
          <el-button text size="small" @click="openRuleImpact(row)">规则</el-button>
          <el-button
            text
            size="small"
            type="danger"
            @click="confirmDelete(row)"
          >删除</el-button>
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

  <el-dialog
    v-model="dialogOpen"
    :title="editingKey ? '编辑工具组' : '新建工具组'"
    width="min(760px, calc(100vw - 32px))"
    destroy-on-close
    :close-on-click-modal="false"
  >
    <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    <el-form label-position="top" @submit.prevent>
      <div class="form-2col" :class="{ 'form-2col--single': Boolean(editingKey) }">
        <el-form-item v-if="!editingKey" required :class="{ 'is-error': fieldInvalid.groupKey }">
          <template #label>
            <FieldLabel label="工具组标识" help="工具组引用的稳定系统标识，创建后不可修改。" />
          </template>
          <el-input
            v-model="form.groupKey"
            class="mono"
            placeholder="例如 k8s_write_tools"
            :disabled="Boolean(editingKey)"
          />
        </el-form-item>
        <el-form-item required :class="{ 'is-error': fieldInvalid.displayName }">
          <template #label>
            <FieldLabel label="展示名" help="在工具组列表和智能体绑定选择器中展示的名称。" />
          </template>
          <el-input v-model="form.displayName" placeholder="例如 Kubernetes 写操作" />
        </el-form-item>
      </div>

      <el-form-item>
        <template #label>
          <FieldLabel label="说明" help="说明这组工具的共同用途、能力边界和典型使用场景。" />
        </template>
        <el-input
          v-model="form.description"
          type="textarea"
          :rows="3"
          resize="vertical"
          placeholder="说明这组工具的共同用途、能力边界和典型使用场景"
        />
      </el-form-item>

      <el-form-item required :class="{ 'is-error': fieldInvalid.skillName }">
        <template #label>
          <FieldLabel label="激活技能" help="当智能体加载该技能时，本组工具会一起激活并进入可用范围。" />
        </template>
        <el-select
          v-model="form.skillName"
          filterable
          placeholder="加载哪个技能时激活本组工具"
          style="width: 100%"
        >
          <el-option
            v-for="item in skillOptions"
            :key="item.value"
            :label="item.label"
            :value="item.value"
            />
        </el-select>
      </el-form-item>

      <el-form-item required :class="{ 'is-error': fieldInvalid.toolBeanNames }">
        <template #label>
          <FieldLabel label="组内工具" help="从工具目录中选择需要纳入本组的工具。" />
        </template>
        <el-select
          v-model="form.toolBeanNames"
          multiple
          collapse-tags
          :max-collapse-tags="0"
          collapse-tags-tooltip
          filterable
          clearable
          placeholder="从工具目录选择"
          style="width: 100%"
        >
          <el-option
            v-for="item in toolOptions"
            :key="item.value"
            :label="item.label"
            :value="item.value"
            />
        </el-select>
      </el-form-item>

      <el-form-item>
        <template #label>
          <FieldLabel label="启用工具组" help="停用后不能新绑定该工具组，已有引用需要调整后才能发布。" />
        </template>
        <el-switch v-model="form.enabled" active-text="启用" inactive-text="停用" />
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="dialogOpen = false">取消</el-button>
      <el-button
        type="primary"
        :loading="saveMutation.isPending.value"
        :disabled="problems.length > 0"
        @click="saveMutation.mutate()"
      >
        {{ editingKey ? '保存' : '创建' }}
      </el-button>
    </template>
  </el-dialog>

  <el-drawer v-model="detailOpen" size="680px" :with-header="false" destroy-on-close>
    <div v-if="detailGroup" class="group-detail">
      <header class="dw__hd">
        <div class="dw__ttl">
          <div class="group-detail__title">
            <h2>{{ detailGroup.displayName }}</h2>
          </div>
          <AppBadge :variant="detailGroup.enabled ? 'ok' : 'off'">
            {{ detailGroup.enabled ? '启用' : '停用' }}
          </AppBadge>
        </div>
        <el-button @click="detailOpen = false">关闭</el-button>
      </header>
      <div class="dw__bd">
        <section class="detail-section">
          <div class="detail-section__hd"><h3>工具组说明</h3></div>
          <p>{{ detailGroup.description || '没有填写工具组说明。' }}</p>
        </section>

        <section class="detail-section">
          <div class="detail-section__hd">
            <h3>激活 Skill</h3>
          </div>
          <span v-if="detailGroup.skillName" class="tag-chip">{{ skillLabel(detailGroup.skillName) }}</span>
          <p v-else class="hint">未绑定激活 Skill。</p>
        </section>

        <section class="detail-section">
          <div class="detail-section__hd">
            <h3>组内工具</h3>
            <span class="hint">{{ detailGroup.tools.length }} 个</span>
          </div>
          <div v-if="detailGroup.tools.length" class="tool-list">
            <div v-for="tool in detailGroup.tools" :key="tool.beanName" class="tool-row">
              <div class="tool-row__main">
                <b class="mono">{{ tool.toolName }}</b>
              </div>
              <span class="hint">{{ tool.description || '没有工具说明' }}</span>
            </div>
          </div>
          <p v-else class="hint">该工具组没有成员工具。</p>
        </section>

        <section class="detail-section">
          <div class="detail-section__hd">
            <h3>影响规则</h3>
            <span class="hint">{{ affectedRulesOfGroup(detailGroup).length }} 条</span>
            <el-button text type="primary" @click="openRuleImpact(detailGroup)">查看规则</el-button>
          </div>
        </section>
      </div>
    </div>
  </el-drawer>

  <el-dialog
    v-model="ruleImpactOpen"
    :title="ruleImpactGroup ? `影响规则 · ${ruleImpactGroup.displayName}` : '影响规则'"
    width="min(720px, calc(100vw - 32px))"
  >
    <template v-if="ruleImpactGroup">
      <div class="impact-head">
        <span>
          汇总工具组级规则和成员工具规则。本页只读展示，规则维护统一在权限规则页完成。
        </span>
        <router-link class="impact-link" to="/permission-rules">去维护规则</router-link>
      </div>
      <p v-if="affectedRulesOfGroup(ruleImpactGroup).length === 0" class="impact-empty">
        暂无影响规则。
      </p>
      <div v-else class="impact-list">
        <div
          v-for="entry in affectedRulesOfGroup(ruleImpactGroup)"
          :key="entry.rule.ruleKey"
          class="impact-item"
        >
          <div class="impact-item__main">
            <b>{{ entry.rule.displayName }}</b>
            <span class="impact-source">{{ entry.source }}</span>
          </div>
          <AppBadge :variant="ruleBehaviorTone(entry.rule)">
            {{ ruleBehaviorLabel(entry.rule) }}
          </AppBadge>
        </div>
      </div>
    </template>
    <template #footer>
      <el-button type="primary" @click="ruleImpactOpen = false">关闭</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.group-name {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.group-name b {
  font-size: 14px;
  font-weight: 600;
  color: var(--t1);
}
.group-detail {
  height: 100%;
}
.group-detail__title {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.group-detail__title h2 {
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
.tool-list {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
}
.tool-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
  gap: var(--s4);
  padding: 12px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.tool-row__main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.tool-row__main b,
.tool-row__main span {
  overflow-wrap: anywhere;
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
.rule-count {
  min-width: 28px;
  padding: 2px 7px;
  border: 1px solid var(--pri-line);
  border-radius: var(--r-sm);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font: 600 12.5px/20px var(--mono);
  cursor: pointer;
}
.rule-count:focus-visible,
.impact-link:focus-visible {
  outline: 2px solid var(--pri-line);
  outline-offset: 2px;
}
.impact-head {
  display: flex;
  align-items: baseline;
  gap: var(--s4);
  margin-bottom: var(--s4);
  color: var(--t2);
  font-size: 13px;
  line-height: 1.65;
}
.impact-link {
  flex: 0 0 auto;
  margin-left: auto;
  color: var(--pri-ink);
}
.impact-empty {
  margin: 0;
  padding: var(--s6);
  border: 1px dashed var(--bd);
  border-radius: var(--r-md);
  color: var(--t3);
  text-align: center;
}
.impact-list {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
}
.impact-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: var(--s3);
  padding: 12px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.impact-item__main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.impact-source {
  color: var(--t3);
  font-size: 12.5px;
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
  .tool-row {
    grid-template-columns: 1fr;
    gap: var(--s2);
  }
}
</style>
