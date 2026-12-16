<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  platformGovernanceApi,
  type AgentRole,
  type DataRole,
  type DataRoleResourceOption,
  type DataRoleResourceRef,
  type DataRoleResourceType,
  type DataRoleUpsert,
} from '@/api/platformGovernance';
import type { AgentMember } from '@/api/platformGovernance';
import { confirmDeleteAction, notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import { queryKeys } from '@/lib/queryKeys';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import DataPager from '@/components/ui/DataPager.vue';
import FieldHelp from '@/components/ui/FieldHelp.vue';
import FieldLabel from '@/components/ui/FieldLabel.vue';

type RoleSection = 'platform' | 'data';

const RESOURCE_SECTIONS: Array<{ type: DataRoleResourceType; label: string }> = [
  { type: 'AGENT', label: '智能体' },
  { type: 'PROMPT', label: '提示词' },
  { type: 'SKILL', label: '技能' },
  { type: 'MCP', label: '外部工具服务' },
  { type: 'TOOL', label: '代码工具' },
  { type: 'MIDDLEWARE', label: '中间件' },
  { type: 'MODEL', label: '模型' },
  { type: 'WORKFLOW', label: '工作流' },
  { type: 'CHANNEL', label: '渠道' },
  { type: 'ENVIRONMENT', label: '环境' },
  { type: 'TOOL_GROUP', label: '工具组' },
  { type: 'SCHEDULE', label: '定时任务' },
];

const queryClient = useQueryClient();
const section = ref<RoleSection>('platform');
const keyword = ref('');
const page = ref(1);
const pageSize = ref(10);
const detailOpen = ref(false);
const selectedPlatformRole = ref<AgentRole | null>(null);
const selectedDataRole = ref<DataRole | null>(null);

const {
  data: platformRoles,
  isLoading: platformLoading,
  error: platformError,
  refetch: refetchPlatform,
  isFetching: platformFetching,
} = useQuery({
  queryKey: queryKeys.platformRoles,
  queryFn: platformGovernanceApi.listRoles,
});

const {
  data: dataRolePage,
  isLoading: dataLoading,
  error: dataError,
  refetch: refetchData,
  isFetching: dataFetching,
} = useQuery({
  queryKey: [...queryKeys.dataRoles, 'page', keyword, page, pageSize],
  queryFn: () => platformGovernanceApi.listDataRolesPage({
    keyword: keyword.value.trim(),
    page: page.value,
    size: pageSize.value,
  }),
  placeholderData: (previous) => previous,
});

const { data: resourceOptions } = useQuery({
  queryKey: queryKeys.dataRoleResources,
  queryFn: platformGovernanceApi.listDataRoleResources,
});
const { data: platformMembers } = useQuery({
  queryKey: queryKeys.platformMembers,
  queryFn: platformGovernanceApi.listMembers,
});

const sectionChips = computed(() => [
  {
    key: 'platform',
    label: '平台角色',
    count: platformRoles.value?.length ?? 0,
  },
  {
    key: 'data',
    label: '数据角色',
    count: dataRolePage.value?.total ?? 0,
  },
]);

const platformVisible = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  const rows = platformRoles.value ?? [];
  if (!q) return rows;
  return rows.filter((role) =>
    [
      role.code,
      role.name,
      role.description ?? '',
      ...role.permissions.map((permission) => `${permission.code} ${permission.name}`),
    ]
      .join(' ')
      .toLowerCase()
      .includes(q),
  );
});

const dataRoles = computed(() => dataRolePage.value?.items ?? []);
const dataVisible = dataRoles;
const dataTotal = computed(() => dataRolePage.value?.total ?? 0);

const platformPageRows = computed(() =>
  platformVisible.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value),
);
const dataPageRows = dataVisible;
watch([section, keyword], () => {
  page.value = 1;
});

function resetFilter() {
  keyword.value = '';
}

function roleCategory(role: AgentRole): { label: string; tone: 'off' | 'rw' | 'ok' | 'err' | 'wait' } {
  if (role.code.endsWith('_ADMIN')) return { label: '超级管理员', tone: 'err' };
  if (role.code.endsWith('_OPERATOR')) return { label: '管理者', tone: 'rw' };
  if (role.code.endsWith('_APPROVER')) return { label: '审批者', tone: 'wait' };
  return { label: '只读用户', tone: 'ok' };
}

function platformAccess(role: AgentRole): string {
  if (role.code.endsWith('_ADMIN') || role.code.endsWith('_OPERATOR')) return '读写';
  if (role.code.endsWith('_APPROVER')) return '只读 + 审批';
  const hasWrite = role.permissions.some(
    (permission) => permission.code.includes(':manage') || permission.code.includes(':write'),
  );
  return hasWrite ? '读写' : '只读';
}

function resourceCount(role: DataRole, type: DataRoleResourceType): number {
  return role.resources.filter((resource) => resource.resourceType === type).length;
}

function resourceCounts(role: DataRole): Array<{ type: DataRoleResourceType; count: number }> {
  return RESOURCE_SECTIONS.map((item) => ({
    type: item.type,
    count: resourceCount(role, item.type),
  })).filter((item) => item.count > 0);
}

function platformPermissionSummary(role: AgentRole): string {
  return role.permissions.length > 0 ? `查看 ${role.permissions.length} 项权限` : '无平台权限';
}

function dataResourceSummary(role: DataRole): string {
  const details = resourceCounts(role)
    .map((item) => `${resourceTypeLabel(item.type)} ${item.count}`)
    .join(' · ');
  return details || '未绑定资源';
}

function openPlatformDetail(role: AgentRole) {
  selectedPlatformRole.value = role;
  selectedDataRole.value = null;
  detailOpen.value = true;
}

function openDataDetail(role: DataRole) {
  selectedDataRole.value = role;
  selectedPlatformRole.value = null;
  detailOpen.value = true;
}

function boundUserLabel(userId: number): string {
  const member = platformMembers.value?.find((item) => item.userId === userId);
  return member ? memberLabel(member) : `#${userId}`;
}

function resourcesOfType(role: DataRole, type: DataRoleResourceType): string[] {
  return role.resources
    .filter((resource) => resource.resourceType === type)
    .map((resource) => resource.resourceKey);
}

// ==================== 数据角色编辑 ====================

interface DataRoleForm {
  roleKey: string;
  displayName: string;
  description: string;
  enabled: boolean;
  resources: Record<DataRoleResourceType, string[]>;
  userIds: number[];
}

function blankForm(): DataRoleForm {
  return {
    roleKey: '',
    displayName: '',
    description: '',
    enabled: true,
    userIds: [],
    resources: {
      AGENT: [],
      PROMPT: [],
      SKILL: [],
      MCP: [],
      TOOL: [],
      MIDDLEWARE: [],
      MODEL: [],
      WORKFLOW: [],
      CHANNEL: [],
      ENVIRONMENT: [],
      TOOL_GROUP: [],
      SCHEDULE: [],
    },
  };
}

const dialogOpen = ref(false);
const editing = ref<DataRole | null>(null);
const form = ref<DataRoleForm>(blankForm());

function optionsOf(type: DataRoleResourceType): DataRoleResourceOption[] {
  return (resourceOptions.value ?? []).filter((item) => item.resourceType === type);
}

function openCreateDataRole() {
  editing.value = null;
  form.value = blankForm();
  dialogOpen.value = true;
}

function openEditDataRole(role: DataRole) {
  editing.value = role;
  const next = blankForm();
  form.value = {
    roleKey: role.roleKey,
    displayName: role.displayName,
    description: role.description ?? '',
    enabled: role.enabled,
    userIds: [...role.userIds],
    resources: next.resources,
  };
  for (const resource of role.resources) {
    form.value.resources[resource.resourceType].push(resource.resourceKey);
  }
  dialogOpen.value = true;
}

const formProblems = computed(() => {
  const result: string[] = [];
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(form.value.roleKey.trim())) {
    result.push('数据角色标识只允许字母、数字、下划线、连字符');
  }
  if (!form.value.displayName.trim()) result.push('数据角色名称不能为空');
  if (RESOURCE_SECTIONS.every((item) => form.value.resources[item.type].length === 0)) {
    result.push('至少选择一个资源');
  }
  return result;
});

/** 字段级校验结果：直接高亮对应控件，不在弹窗底部汇总缺失项。 */
const fieldInvalid = computed(() => ({
  roleKey: !editing.value && !/^[A-Za-z0-9_-]{1,128}$/.test(form.value.roleKey.trim()),
  displayName: !form.value.displayName.trim(),
  resources: RESOURCE_SECTIONS.every((item) => form.value.resources[item.type].length === 0),
}));
function resources(): DataRoleResourceRef[] {
  return RESOURCE_SECTIONS.flatMap((item) =>
    form.value.resources[item.type].map((resourceKey) => ({
      resourceType: item.type,
      resourceKey,
    })),
  );
}

function payload(): DataRoleUpsert {
  return {
    roleKey: form.value.roleKey.trim(),
    displayName: form.value.displayName.trim(),
    description: form.value.description.trim(),
    enabled: form.value.enabled,
    resources: resources(),
    userIds: [...form.value.userIds],
  };
}

const saveDataRole = useMutation({
  mutationFn: async () => {
    if (formProblems.value.length) throw new Error(formProblems.value.join('；'));
    return editing.value
      ? platformGovernanceApi.updateDataRole(editing.value.roleKey, payload())
      : platformGovernanceApi.createDataRole(payload());
  },
  onSuccess: async () => {
    dialogOpen.value = false;
    notifySuccess(editing.value ? '数据角色已保存' : '数据角色已创建');
    await queryClient.invalidateQueries({ queryKey: queryKeys.dataRoles });
  },
  onError: (error) => notifyFailure(error, '保存数据角色失败'),
});

/** 缺项时只让输入框/选择框报红，不拿通知弹窗重复念一遍字段名。 */
function submitDataRole(): void {
  if (formProblems.value.length > 0) return;
  saveDataRole.mutate();
}

const removeDataRole = useMutation({
  mutationFn: platformGovernanceApi.deleteDataRole,
  onSuccess: async () => {
    notifySuccess('数据角色已删除');
    await queryClient.invalidateQueries({ queryKey: queryKeys.dataRoles });
  },
  onError: (error) => notifyFailure(error, '删除数据角色失败'),
});

async function confirmDelete(role: DataRole) {
  const ok = await confirmDeleteAction({
    entity: '数据角色',
    name: role.displayName,
    detail: '绑定到该角色的用户会失去对应资源访问权限。',
  });
  if (!ok) return;
  removeDataRole.mutate(role.roleKey);
}

function resourceTypeLabel(type: DataRoleResourceType): string {
  return RESOURCE_SECTIONS.find((item) => item.type === type)?.label ?? type;
}

function resourceOptionLabel(item: DataRoleResourceOption): string {
  const source = item.source === 'CODE_SCAN' ? '代码扫描' : item.ownerId ? `创建人 ${item.ownerId}` : '共享';
  return `${item.displayName || item.resourceKey} · ${source}`;
}

function memberLabel(member: AgentMember): string {
  return member.displayName || member.username;
}

function resourceLabel(type: DataRoleResourceType, resourceKey: string): string {
  const option = resourceOptions.value?.find(
    (item) => item.resourceType === type && item.resourceKey === resourceKey,
  );
  return option?.displayName || resourceKey;
}
</script>

<template>
  <PageHeader
    title="角色"
    subtitle="管理平台角色与数据角色的访问范围。"
  >
    <template #actions>
      <el-button
        :loading="section === 'platform' ? platformFetching : dataFetching"
        @click="section === 'platform' ? refetchPlatform() : refetchData()"
      >
        刷新
      </el-button>
      <el-button v-if="section === 'data'" type="primary" @click="openCreateDataRole">
        新建数据角色
      </el-button>
    </template>
  </PageHeader>

  <FilterBar
    :result="{
      count: section === 'platform' ? platformPageRows.length : dataPageRows.length,
      total: section === 'platform' ? platformVisible.length : dataTotal,
      noun: '个角色',
    }"
  >
    <template #chips>
      <FilterChips v-model="section" :items="sectionChips" label="角色类型" />
    </template>
    <FilterField label="关键字" width="320px">
      <el-input v-model="keyword" clearable placeholder="角色名 / 编码 / 资源" />
    </FilterField>
    <template #actions>
      <el-button :disabled="!keyword" @click="resetFilter">重置</el-button>
    </template>
  </FilterBar>

  <TableCard v-if="section === 'platform'" :loading="platformLoading">
    <EmptyState
      v-if="platformError"
      title="读不到 IAM 平台角色"
      :hint="(platformError as Error).message"
    />
    <EmptyState
      v-else-if="platformVisible.length === 0"
      :title="platformRoles?.length ? '没有符合条件的平台角色' : 'IAM 还没有 Agent 平台角色'"
    />
    <el-table v-else :data="platformPageRows" @row-click="openPlatformDetail">
      <el-table-column label="平台角色" min-width="220">
        <template #default="{ row }">
          <div class="role-name">
            <b>{{ row.name }}</b>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="分类" width="120">
        <template #default="{ row }">
          <AppBadge :variant="roleCategory(row).tone">{{ roleCategory(row).label }}</AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="能力" width="120">
        <template #default="{ row }">
          <AppBadge :variant="platformAccess(row) === '只读' ? 'ok' : 'rw'">
            {{ platformAccess(row) }}
          </AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="平台权限" min-width="180">
        <template #default="{ row }">
          <button
            type="button"
            class="meta-summary"
            :aria-label="`查看角色 ${row.name} 的平台权限`"
            @click.stop="openPlatformDetail(row)"
          >
            <span>{{ platformPermissionSummary(row) }}</span>
          </button>
        </template>
      </el-table-column>
      <el-table-column label="说明" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">
          <span :class="{ muted: !row.description }">{{ row.description || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <AppBadge :variant="row.status === 1 ? 'ok' : 'err'">
            {{ row.status === 1 ? '启用' : '停用' }}
          </AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="100" align="right">
        <template #default="{ row }">
          <el-button link type="primary" @click.stop="openPlatformDetail(row)">详情</el-button>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>

  <TableCard v-else :loading="dataLoading">
    <EmptyState v-if="dataError" title="读不到数据角色" :hint="(dataError as Error).message" />
    <EmptyState
      v-else-if="dataVisible.length === 0"
      :title="dataTotal ? '没有符合条件的数据角色' : '还没有数据角色'"
      hint="新建数据角色，并绑定可访问的 Agent、Prompt 和 Tool。"
    >
      <template #action>
        <el-button type="primary" @click="openCreateDataRole">新建数据角色</el-button>
      </template>
    </EmptyState>
    <el-table v-else :data="dataPageRows" @row-click="openDataDetail">
      <el-table-column label="数据角色" min-width="220">
        <template #default="{ row }">
          <div class="role-name">
            <b>{{ row.displayName }}</b>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="资源概览" min-width="300">
        <template #default="{ row }">
          <button
            type="button"
            class="meta-summary"
            :aria-label="`查看数据角色 ${row.displayName} 的资源范围`"
            @click.stop="openDataDetail(row)"
          >
            <span>{{ dataResourceSummary(row) }}</span>
          </button>
        </template>
      </el-table-column>
      <el-table-column label="绑定用户" width="100" align="right">
        <template #default="{ row }">
          <span class="mono">{{ row.userIds.length }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <AppBadge :variant="row.enabled ? 'ok' : 'err'">
            {{ row.enabled ? '启用' : '停用' }}
          </AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="190" align="right">
        <template #default="{ row }">
          <el-button link type="primary" @click.stop="openDataDetail(row)">详情</el-button>
          <el-button link type="primary" @click.stop="openEditDataRole(row)">编辑</el-button>
          <el-button link type="danger" @click.stop="confirmDelete(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>

  <DataPager
    v-if="section === 'platform' && !platformLoading && !platformError && platformVisible.length > 0"
    v-model:page="page"
    v-model:page-size="pageSize"
    :total="platformVisible.length"
  />
  <DataPager
    v-else-if="section === 'data' && !dataLoading && !dataError && dataTotal > 0"
    v-model:page="page"
    v-model:page-size="pageSize"
    :total="dataTotal"
  />

  <el-drawer v-model="detailOpen" size="720px" :with-header="false" destroy-on-close>
    <div v-if="selectedPlatformRole" class="role-detail">
      <header class="dw__hd">
        <div class="dw__ttl">
          <div class="role-detail__title">
            <h2>{{ selectedPlatformRole.name }}</h2>
          </div>
          <AppBadge :variant="roleCategory(selectedPlatformRole).tone">
            {{ roleCategory(selectedPlatformRole).label }}
          </AppBadge>
          <AppBadge :variant="selectedPlatformRole.status === 1 ? 'ok' : 'err'">
            {{ selectedPlatformRole.status === 1 ? '启用' : '停用' }}
          </AppBadge>
        </div>
        <el-button @click="detailOpen = false">关闭</el-button>
      </header>
      <div class="dw__bd">
        <section class="detail-section">
          <div class="detail-section__hd"><h3>角色说明</h3></div>
          <p>{{ selectedPlatformRole.description || '没有填写角色说明。' }}</p>
          <p class="hint">平台能力：{{ platformAccess(selectedPlatformRole) }}</p>
        </section>
        <section class="detail-section">
          <div class="detail-section__hd">
            <h3>平台权限</h3>
            <span class="hint">{{ selectedPlatformRole.permissions.length }} 项</span>
          </div>
          <div v-if="selectedPlatformRole.permissions.length" class="permission-list">
            <div
              v-for="permission in selectedPlatformRole.permissions"
              :key="permission.id"
              class="permission-row"
            >
              <b>{{ permission.name }}</b>
            </div>
          </div>
          <p v-else class="hint">该角色没有平台权限。</p>
        </section>
      </div>
    </div>

    <div v-else-if="selectedDataRole" class="role-detail">
      <header class="dw__hd">
        <div class="dw__ttl">
          <div class="role-detail__title">
            <h2>{{ selectedDataRole.displayName }}</h2>
          </div>
          <AppBadge :variant="selectedDataRole.enabled ? 'ok' : 'err'">
            {{ selectedDataRole.enabled ? '启用' : '停用' }}
          </AppBadge>
        </div>
        <el-button @click="detailOpen = false">关闭</el-button>
      </header>
      <div class="dw__bd">
        <section class="detail-section">
          <div class="detail-section__hd"><h3>角色说明</h3></div>
          <p>{{ selectedDataRole.description || '没有填写角色说明。' }}</p>
        </section>
        <section class="detail-section">
          <div class="detail-section__hd">
            <h3>资源范围</h3>
            <span class="hint">{{ selectedDataRole.resources.length }} 项</span>
          </div>
          <div class="resource-groups">
            <div
              v-for="item in RESOURCE_SECTIONS"
              v-show="resourcesOfType(selectedDataRole, item.type).length > 0"
              :key="item.type"
              class="resource-group"
            >
              <div class="resource-group__hd">
                <b>{{ item.label }}</b>
                <span class="hint">{{ resourcesOfType(selectedDataRole, item.type).length }}</span>
              </div>
              <div class="row wrap">
                <span
                  v-for="resourceKey in resourcesOfType(selectedDataRole, item.type)"
                  :key="resourceKey"
                  class="tag-chip mono"
                >{{ resourceLabel(item.type, resourceKey) }}</span>
              </div>
            </div>
          </div>
        </section>
        <section class="detail-section">
          <div class="detail-section__hd">
            <h3>绑定用户</h3>
            <span class="hint">{{ selectedDataRole.userIds.length }} 人</span>
          </div>
          <div v-if="selectedDataRole.userIds.length" class="user-list">
            <span
              v-for="userId in selectedDataRole.userIds"
              :key="userId"
              class="tag-chip"
            >{{ boundUserLabel(userId) }}</span>
          </div>
          <p v-else class="hint">没有绑定用户。</p>
        </section>
      </div>
    </div>
  </el-drawer>

  <el-dialog
    v-model="dialogOpen"
    :title="editing ? `编辑数据角色 · ${editing.displayName}` : '新建数据角色'"
    width="760px"
    destroy-on-close
  >
    <el-form label-position="top">
      <div class="form-grid" :class="{ 'form-grid--single': Boolean(editing) }">
        <el-form-item v-if="!editing" required :class="{ 'is-error': fieldInvalid.roleKey }">
          <template #label>
            <FieldLabel label="角色标识" help="数据角色的稳定系统标识，创建后不可修改。" />
          </template>
          <el-input
            v-model="form.roleKey"
            :disabled="Boolean(editing)"
            placeholder="例如 CODEFIX_OPERATOR"
          />
        </el-form-item>
        <el-form-item required :class="{ 'is-error': fieldInvalid.displayName }">
          <template #label>
            <FieldLabel label="角色名称" help="在角色列表和用户授权界面展示的名称。" />
          </template>
          <el-input v-model="form.displayName" placeholder="例如 代码修复操作员" />
        </el-form-item>
      </div>
      <el-form-item>
        <template #label>
          <FieldLabel label="说明" help="说明该角色的职责范围、适用人员和授权边界。" />
        </template>
        <el-input v-model="form.description" type="textarea" :rows="2" placeholder="该角色负责什么" />
      </el-form-item>
      <el-form-item required :class="{ 'is-error': fieldInvalid.resources }">
        <template #label>
          <FieldLabel
            label="资源访问范围"
            help="选择该数据角色可以访问的具体智能体、提示词、模型、工作流等资源。"
          />
        </template>
        <div class="resource-pickers">
          <div
            v-for="resourceSection in RESOURCE_SECTIONS"
            :key="resourceSection.type"
            class="resource-picker"
          >
            <div class="resource-picker__hd">
              <b class="row">
                <span>{{ resourceSection.label }}</span>
                <FieldHelp
                  :label="resourceSection.label"
                  :content="`选择该角色可以访问的${resourceSection.label}资源；未选择的资源默认为无权限。`"
                />
              </b>
              <span>已选 {{ form.resources[resourceSection.type].length }}</span>
            </div>
            <el-select
              v-model="form.resources[resourceSection.type]"
              multiple
              filterable
              collapse-tags
              :max-collapse-tags="0"
              collapse-tags-tooltip
              style="width: 100%"
              :placeholder="`选择可访问的 ${resourceSection.label}`"
            >
              <el-option
                v-for="item in optionsOf(resourceSection.type)"
                :key="item.resourceKey"
                :label="resourceOptionLabel(item)"
                :value="item.resourceKey"
                :disabled="item.status === 'DISABLED'"
              />
            </el-select>
          </div>
        </div>
      </el-form-item>
      <el-form-item>
        <template #label>
          <FieldLabel label="绑定用户" help="选择拥有该数据角色的平台用户；用户会继承本页配置的资源访问范围。" />
        </template>
        <el-select
          v-model="form.userIds"
          multiple
          filterable
          collapse-tags
          :max-collapse-tags="0"
          collapse-tags-tooltip
          style="width: 100%"
          placeholder="选择拥有该数据角色的 Agent 平台用户"
        >
          <el-option
            v-for="member in platformMembers ?? []"
            :key="member.userId"
            :label="memberLabel(member)"
            :value="member.userId"
            :disabled="member.status !== 1"
          />
        </el-select>
      </el-form-item>
      <el-form-item>
        <template #label>
          <FieldLabel label="启用角色" help="停用后角色规则保留，但不再向绑定用户授予资源访问权限。" />
        </template>
        <el-switch v-model="form.enabled" active-text="启用" inactive-text="停用" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="dialogOpen = false">取消</el-button>
      <el-button type="primary" :loading="saveDataRole.isPending.value" @click="submitDataRole">
        保存
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
:deep(.el-table__body tr) {
  cursor: pointer;
}
.role-name {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.role-detail {
  height: 100%;
}

.role-detail__title {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.role-detail__title h2 {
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

.permission-list,
.resource-groups {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
}

.permission-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--s3);
  padding: 10px 12px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
}

.permission-row b {
  color: var(--t1);
  font-size: 13px;
}

.resource-group {
  padding: 12px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-md);
}

.resource-group__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: var(--s2);
}

.user-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s2);
}
.role-name b {
  font-size: 13.5px;
}
.role-name span {
  color: var(--t3);
  font-size: 12px;
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s4);
}
.form-grid--single {
  grid-template-columns: minmax(0, 1fr);
}
.form-error {
  margin: 0;
  color: var(--red);
  font-size: 12.5px;
}
.resource-pickers {
  display: grid;
  gap: var(--s3);
  width: 100%;
}
.resource-picker {
  padding: 10px 12px 12px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.resource-picker__hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s3);
  margin-bottom: 7px;
}
.resource-picker__hd b {
  font-size: 12.5px;
  font-weight: 600;
}
.resource-picker__hd span {
  color: var(--t3);
  font-size: 11.5px;
}
.resource-hint {
  margin: -4px 0 var(--s3);
  color: var(--t3);
  font-size: 12px;
  line-height: 1.6;
}
@media (max-width: 720px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
