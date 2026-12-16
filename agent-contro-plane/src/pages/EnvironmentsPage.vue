<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
/*
 * 环境页按四个职责组织：
 *
 *   环境 → 变量分组 → 分组实例 → 实例自己的固定键值
 *
 * 页面壳只负责取数、筛选和组合各管理入口；环境编辑、实例管理、分组管理
 * 各自维护自己的草稿与写操作，避免所有状态和弹窗堆在同一个组件里。
 */
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import AppNote from '@/components/ui/AppNote.vue';
import DataPager from '@/components/ui/DataPager.vue';
import FieldHelp from '@/components/ui/FieldHelp.vue';
import FieldLabel from '@/components/ui/FieldLabel.vue';
import { listEnvironmentsPage } from '@/api/controlplane';
import type { EnvInstanceRow, EnvRow } from '@/api/controlplane/types';
import { useEnvironmentCatalog } from '@/features/environments/useEnvironmentCatalog';
import { useEnvironmentEditor } from '@/features/environments/useEnvironmentEditor';
import { useInstanceManager } from '@/features/environments/useInstanceManager';
import { useGroupManager } from '@/features/environments/useGroupManager';
import { useDebounce } from '@/lib/useDebounce';

const catalog = useEnvironmentCatalog();
const {
  groupsLoading,
  groupsError,
  instancesLoading,
  instancesError,
  groupList,
  instanceCountOf,
} = catalog;

const page = ref(1);
const pageSize = ref(10);
const keywordFilter = ref('');
const keyword = useDebounce(keywordFilter, 250);
const completenessFilter = ref<'all' | 'full' | 'partial' | 'empty'>('all');
const query = computed(() => ({
  keyword: keyword.value ?? '',
  completeness: completenessFilter.value,
  page: page.value,
  size: pageSize.value,
}));
const { data: envPage, isLoading, error } = useQuery({
  queryKey: ['environments', 'page', query],
  queryFn: () => listEnvironmentsPage(query.value),
  placeholderData: (previous) => previous,
});
const visible = computed(() => envPage.value?.items ?? []);
const total = computed(() => envPage.value?.total ?? 0);
const isFiltered = computed(
  () => Boolean(keywordFilter.value.trim()) || completenessFilter.value !== 'all',
);
watch([keyword, completenessFilter], () => {
  page.value = 1;
});

function resetFilters() {
  keywordFilter.value = '';
  completenessFilter.value = 'all';
}

function completenessVariant(row: EnvRow): 'ok' | 'wait' | 'off' {
  if (row.groups.length === 0 || row.groups.every((group) => group.status === 'EMPTY')) {
    return 'off';
  }
  if (row.groups.some((group) => group.status === 'PARTIAL')) return 'wait';
  return 'ok';
}

const editor = useEnvironmentEditor(catalog);
const {
  drawerOpen,
  creating,
  detailLoading,
  head,
  addGroupDialogOpen,
  addGroupCode,
  instancePickerOpen,
  instancePickerCodes,
  addableGroups,
  entryGroups,
  instancePickerGroup,
  envCodeIssue,
  canSave,
  saveEnvMutation,
  openCreate,
  openEdit,
  openCopy,
  confirmDelete,
  openAddGroupDialog,
  confirmAddGroup,
  removeGroupFromDraft,
  openInstancePicker,
  confirmInstancePicker,
  submit,
} = editor;

let closeGroupInInstanceManager = (_groupCode: string): void => {};

const groupManager = useGroupManager(catalog, {
  onGroupDeleted: (groupCode) => closeGroupInInstanceManager(groupCode),
});
const {
  groupDialogOpen,
  editingGroupCode,
  groupForm,
  groupKeyIssues,
  groupCodeIssue,
  canSaveGroup,
  saveGroupMutation,
  openCreateGroup,
  openEditGroup,
  addGroupKey,
  removeGroupKey,
  submitGroup,
  confirmDeleteEditingGroup,
} = groupManager;

const instanceManager = useInstanceManager(catalog, {
  removeDraftInstance: editor.removeDraftInstance,
  openGroupEditor: groupManager.openEditGroup,
});
const {
  instanceManagerOpen,
  managerGroupCode,
  managerGroup,
  managerInstances,
  instanceDialogOpen,
  editingInstance,
  instanceForm,
  instanceConfigValues,
  instanceConfigLoading,
  instanceConfigError,
  instanceConfigKeys,
  instanceConfigIssues,
  instanceFormIssue,
  canSaveInstance,
  instanceGroupLocked,
  openInstanceManager,
  openCreateInstance,
  openEditInstance,
  submitInstance,
  confirmDeleteInstance,
  onInstanceGroupChange,
} = instanceManager;

/** 实例 / 变量分组的字段级校验：只高亮对应控件，不再在底部汇总缺失项。 */
const instanceFieldInvalid = computed(() => {
  const form = instanceForm.value;
  const code = form.instanceCode.trim();
  return {
    groupCode: !form.groupCode,
    instanceCode: !code
      || !/^[A-Za-z0-9_-]{1,64}$/.test(code)
      || instanceFormIssue.value.includes('已存在'),
    displayName: form.displayName.trim().length > 128,
  };
});
const groupFieldInvalid = computed(() => ({
  groupCode: Boolean(groupCodeIssue.value),
  displayName: !groupForm.value.displayName.trim(),
}));
const groupPage = ref(1);
const groupPageSize = ref(10);
const groupRows = computed(() =>
  groupList.value.slice(
    (groupPage.value - 1) * groupPageSize.value,
    groupPage.value * groupPageSize.value,
  ),
);
const managerInstancePage = ref(1);
const managerInstancePageSize = ref(10);
const managerInstanceRows = computed(() =>
  managerInstances.value.slice(
    (managerInstancePage.value - 1) * managerInstancePageSize.value,
    managerInstancePage.value * managerInstancePageSize.value,
  ),
);

closeGroupInInstanceManager = (groupCode) => {
  if (managerGroupCode.value === groupCode) instanceManagerOpen.value = false;
};
</script>

<template>
  <PageHeader>
    <template #actions>
      <el-button type="primary" @click="openCreate">+ 新增环境</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total, noun: '个环境' }">
    <FilterField label="关键字" width="250px">
      <el-input v-model="keywordFilter" placeholder="环境名 / 编码 / 说明" clearable />
    </FilterField>
    <FilterField label="配置情况" width="180px">
      <el-select v-model="completenessFilter">
        <el-option label="全部" value="all" />
        <el-option label="必填项已配齐" value="full" />
        <el-option label="有空着的必填项" value="partial" />
        <el-option label="一个值都没有" value="empty" />
      </el-select>
    </FilterField>
    <template #actions>
      <el-button v-if="isFiltered" text @click="resetFilters">清空筛选</el-button>
    </template>
  </FilterBar>

  <TableCard :loading="isLoading">
    <EmptyState
      v-if="error"
      title="读不到环境清单"
      :hint="(error as Error).message"
    />
    <EmptyState
      v-else-if="visible.length === 0"
      :title="total === 0 && !isFiltered ? '还没有环境' : '没有匹配的环境'"
    />
    <el-table v-else :data="visible" row-key="envCode">
      <el-table-column label="环境" width="280">
        <template #default="{ row }">
          <div class="row wrap">
            <span class="strong">{{ row.displayName }}</span>
            <AppBadge v-if="!row.enabled" variant="off">已停用</AppBadge>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="配置概览" width="180">
        <template #default="{ row }">
          <div class="summary">
            <AppBadge
              :variant="completenessVariant(row)"
              title="已填必填项 / 当前环境已绑定实例的必填项总数"
            >
              {{ row.requiredKeys > 0 ? `${row.readyKeys} / ${row.requiredKeys}` : '无必填项' }}
            </AppBadge>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="说明" min-width="320" show-overflow-tooltip>
        <template #default="{ row }">
          <span :class="{ muted: !row.description }">{{ row.description || '—' }}</span>
        </template>
      </el-table-column>

      <el-table-column label="操作" width="180" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button link type="primary" @click="openCopy(row)">复制</el-button>
          <el-button link type="danger" @click="confirmDelete(row)">删除</el-button>
        </template>
      </el-table-column>

      <template #empty>
        <EmptyState title="没有环境" />
      </template>
    </el-table>

  </TableCard>

  <DataPager
    v-if="!isLoading && !error && total > 0"
    v-model:page="page"
    v-model:page-size="pageSize"
    :total="total"
  />

  <TableCard
    id="env-groups"
    class="grp-card"
    title="分组管理"
    :count="groupList.length"
    :loading="groupsLoading || instancesLoading"
  >
    <template #actions>
      <el-button @click="openCreateGroup">+ 新增分组</el-button>
    </template>

    <AppNote v-if="groupsError" tone="warn" class="mb">
      分组读取失败：{{ (groupsError as Error).message }}。环境清单仍可查看，但无法新增或编辑变量。
    </AppNote>
    <EmptyState
      v-else-if="groupList.length === 0"
      title="还没有变量分组"
    >
      <template #action>
        <el-button type="primary" @click="openCreateGroup">+ 新增分组</el-button>
      </template>
    </EmptyState>
    <el-table v-else :data="groupRows" row-key="groupCode">
      <el-table-column label="分组" min-width="320">
        <template #default="{ row }">
          <div class="row wrap">
            <span class="strong">{{ row.displayName }}</span>
            <AppBadge v-if="row.builtin" variant="ro">内置</AppBadge>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="实例" width="150">
        <template #default="{ row }">
          <span>{{ instanceCountOf(row.groupCode) }} 个</span>
        </template>
      </el-table-column>

      <el-table-column label="组内键" width="100">
        <template #default="{ row }">{{ row.keys.length }} 个</template>
      </el-table-column>

      <el-table-column label="操作" width="110" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openInstanceManager(row.groupCode)">管理</el-button>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>
  <DataPager
    v-if="!groupsLoading && !groupsError && groupList.length > 0"
    v-model:page="groupPage"
    v-model:page-size="groupPageSize"
    :total="groupList.length"
  />

  <el-drawer
    v-model="instanceManagerOpen"
    size="720px"
    :with-header="false"
    :close-on-click-modal="false"
  >
    <div class="dw">
      <header class="dw__hd">
        <div class="dw__ttl">
          <h2>实例管理</h2>
          <span v-if="managerGroup?.displayName" class="env-name">
            {{ managerGroup.displayName }}
          </span>
          <AppBadge v-if="managerGroup?.builtin" variant="ro">内置</AppBadge>
        </div>
        <div class="dw__act">
          <el-button v-if="managerGroup" @click="openEditGroup(managerGroup)">编辑分组</el-button>
          <el-button @click="instanceManagerOpen = false">关闭</el-button>
        </div>
      </header>

      <div class="dw__bd">
        <div class="im__hd">
          <div class="im__meta">
            <span class="im__name">{{ managerGroup?.displayName || '未命名环境' }}</span>
            <span class="muted">{{ managerInstances.length }} 个实例</span>
          </div>
          <el-button
            type="primary"
            plain
            :disabled="!managerGroup"
            @click="openCreateInstance(managerGroupCode)"
          >
            + 新增实例
          </el-button>
        </div>

        <AppNote v-if="instancesError" tone="warn" class="mt">
          实例读取失败：{{ (instancesError as Error).message }}
        </AppNote>
        <div v-else-if="instancesLoading" class="loading">加载中…</div>
        <EmptyState
          v-else-if="managerInstances.length === 0"
          title="还没有实例"
        >
          <template #action>
            <el-button type="primary" @click="openCreateInstance(managerGroupCode)">
              + 新增实例
            </el-button>
          </template>
        </EmptyState>
        <el-table
          v-else
          :data="managerInstanceRows"
          :row-key="(row: EnvInstanceRow) => `${row.groupCode}/${row.instanceCode}`"
        >
          <el-table-column label="实例" min-width="240">
            <template #default="{ row }">
              <div class="im__instance">
                <span class="strong">{{ row.displayName || row.instanceCode }}</span>
              </div>
            </template>
          </el-table-column>

          <el-table-column label="状态" width="100">
            <template #default="{ row }">
              <AppBadge :variant="row.enabled ? 'ok' : 'off'">
                {{ row.enabled ? '启用' : '停用' }}
              </AppBadge>
            </template>
          </el-table-column>

          <el-table-column label="操作" width="140" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openEditInstance(row)">编辑</el-button>
              <el-button link type="danger" @click="confirmDeleteInstance(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <DataPager
          v-if="managerInstances.length > 0"
          v-model:page="managerInstancePage"
          v-model:page-size="managerInstancePageSize"
          :total="managerInstances.length"
        />
      </div>
    </div>
  </el-drawer>

  <el-drawer
    v-model="drawerOpen"
    size="980px"
    :with-header="false"
    :close-on-click-modal="false"
  >
    <div class="dw">
      <header class="dw__hd">
        <div class="dw__ttl">
          <h2>{{ creating ? '新增环境' : '编辑环境' }}</h2>
          <span v-if="!creating && head.displayName" class="env-name">
            {{ head.displayName }}
          </span>
          <AppBadge v-if="creating" variant="react">新建</AppBadge>
          <AppBadge v-else-if="!head.enabled" variant="off">已停用</AppBadge>
        </div>
        <div class="dw__act">
          <el-button @click="drawerOpen = false">取消</el-button>
          <el-button
            type="primary"
            :loading="saveEnvMutation.isPending.value"
            :disabled="!canSave"
            @click="submit"
          >
            保存
          </el-button>
        </div>
      </header>

      <div v-if="detailLoading" class="loading">加载中…</div>
      <div v-else class="dw__bd">
        <el-form label-position="top" class="form-grid">
          <el-form-item v-if="creating">
            <template #label>
              <FieldLabel label="环境编码" help="环境的稳定系统标识，用于工具和环境绑定；创建后不可修改。" />
            </template>
            <el-input v-model="head.envCode" :disabled="!creating" placeholder="如 ghana-uat" />
            <div v-if="envCodeIssue" class="hint hint--bad">{{ envCodeIssue }}</div>
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel label="展示名" help="在环境列表和选择器中展示的名称。" />
            </template>
            <el-input v-model="head.displayName" placeholder="如 加纳 UAT" />
          </el-form-item>
          <el-form-item class="form-grid__wide">
            <template #label>
              <FieldLabel label="说明" help="说明环境用途、地域、数据范围或维护负责人。" />
            </template>
            <el-input
              v-model="head.description"
              type="textarea"
              :rows="2"
              placeholder="请输入说明"
            />
          </el-form-item>
          <el-form-item class="form-grid__wide">
            <template #label>
              <FieldLabel label="启用环境" help="停用后该环境不可用于新的智能体调用或定时任务。" />
            </template>
            <div class="row wrap">
            <el-switch v-model="head.enabled" />
            </div>
          </el-form-item>
        </el-form>

        <section class="vars">
          <header class="vars__hd">
            <h3 class="vars__ttl">分组与实例</h3>
            <el-button
              class="vars__add-group"
              type="primary"
              plain
              size="small"
              :disabled="addableGroups.length === 0"
              :title="addableGroups.length === 0 ? '所有分组都已添加' : ''"
              @click="openAddGroupDialog"
            >
              + 添加分组
            </el-button>
          </header>

          <div v-if="entryGroups.length === 0" class="vars__empty">
            <span class="vars__empty-title">
              {{ groupList.length === 0 ? '还没有变量分组' : '还没有选择分组' }}
            </span>
            <span class="muted">
              {{ groupList.length === 0 ? '请先到分组管理中新增分组。' : '从右上角「添加分组」开始，环境只做绑定选择。' }}
            </span>
          </div>

          <section v-for="group in entryGroups" :key="group.groupCode" class="vg">
            <header class="vg__hd">
              <div class="vg__meta">
                <h4 class="vg__ttl">{{ group.displayName }}</h4>
              </div>
              <div class="vg__actions">
                <span class="vg__count">{{ group.boundCodes.length }} 个实例</span>
                <el-button size="small" @click="openInstancePicker(group.groupCode)">
                  实例
                </el-button>
                <el-button link type="danger" @click="removeGroupFromDraft(group.groupCode)">
                  移除分组
                </el-button>
              </div>
            </header>
          </section>
        </section>
      </div>
    </div>
  </el-drawer>

  <el-dialog
    v-model="addGroupDialogOpen"
    title="添加分组"
    width="440px"
    :close-on-click-modal="false"
  >
    <el-form label-position="top" class="add-form">
      <el-form-item>
        <template #label>
          <FieldLabel label="变量分组" help="选择要绑定到当前环境的一组相关变量。" />
        </template>
        <el-select v-model="addGroupCode" filterable placeholder="请选择分组">
          <el-option
            v-for="group in addableGroups"
            :key="group.groupCode"
            :label="group.displayName"
            :value="group.groupCode"
          />
        </el-select>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="addGroupDialogOpen = false">取消</el-button>
      <el-button type="primary" :disabled="!addGroupCode" @click="confirmAddGroup">
        添加
      </el-button>
    </template>
  </el-dialog>

  <el-dialog
    v-model="instancePickerOpen"
    :title="`选择实例${instancePickerGroup ? ` · ${instancePickerGroup.displayName}` : ''}`"
    width="520px"
    :close-on-click-modal="false"
  >
    <el-form label-position="top" class="add-form">
      <el-form-item>
        <template #label>
          <FieldLabel label="实例" help="选择该变量分组下要提供给当前环境的具体实例。" />
        </template>
        <el-select
          v-model="instancePickerCodes"
          multiple
          collapse-tags
          :max-collapse-tags="0"
          collapse-tags-tooltip
          filterable
          :disabled="!instancePickerGroup || instancePickerGroup.options.length === 0"
          :placeholder="instancePickerGroup?.options.length === 0 ? '该分组暂无实例' : '请选择实例'"
        >
          <el-option
            v-for="item in instancePickerGroup?.options ?? []"
            :key="item.instanceCode"
            :label="item.displayName || item.instanceCode"
            :value="item.instanceCode"
          />
        </el-select>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="instancePickerOpen = false">取消</el-button>
      <el-button type="primary" @click="confirmInstancePicker">确定</el-button>
    </template>
  </el-dialog>

  <el-dialog
    v-model="instanceDialogOpen"
    :title="editingInstance ? '编辑实例' : '新增实例'"
    width="760px"
    :close-on-click-modal="false"
  >
    <el-form label-position="top" class="add-form">
      <el-form-item required :class="{ 'is-error': instanceFieldInvalid.groupCode }">
        <template #label>
          <FieldLabel label="所属分组" help="实例必须归属于一个变量分组，并继承该分组的键定义。" />
        </template>
        <el-select
          v-model="instanceForm.groupCode"
          filterable
          :disabled="instanceGroupLocked"
          @change="onInstanceGroupChange"
        >
          <el-option
            v-for="group in groupList"
            :key="group.groupCode"
            :label="group.displayName"
            :value="group.groupCode"
          />
        </el-select>
      </el-form-item>

      <el-form-item v-if="!editingInstance" required :class="{ 'is-error': instanceFieldInvalid.instanceCode }">
        <template #label>
          <FieldLabel label="实例标识" help="实例的稳定系统标识，创建后不可修改。" />
        </template>
        <el-input
          v-model="instanceForm.instanceCode"
          :disabled="!!editingInstance"
          placeholder="如 report / backup"
        />
      </el-form-item>

      <el-form-item :class="{ 'is-error': instanceFieldInvalid.displayName }">
        <template #label>
          <FieldLabel label="展示名" help="在环境详情和实例选择器中展示的名称。" />
        </template>
        <el-input v-model="instanceForm.displayName" placeholder="如 报表库 NineData" />
      </el-form-item>

      <el-form-item>
        <template #label>
          <FieldLabel label="启用实例" help="停用后该实例不可再被环境选择使用。" />
        </template>
        <el-switch v-model="instanceForm.enabled" />
      </el-form-item>

    </el-form>

    <section class="ic">
      <header class="ic__hd">
        <h3 class="ic__ttl">配置值</h3>
        <span class="ic__note">实例固定配置，绑定该实例的环境共用</span>
      </header>

      <div v-if="instanceConfigLoading" class="ic__state">加载中…</div>
      <div v-else-if="instanceConfigError" class="hint hint--bad">{{ instanceConfigError }}</div>
      <div v-else-if="instanceConfigKeys.length === 0" class="ic__empty">
        该分组还没有定义组内键。
      </div>
      <div v-else class="ic__list">
        <div
          v-for="key in instanceConfigKeys"
          :key="key.keyCode"
          class="ic__row"
          :class="{ 'ic__row--bad': instanceConfigIssues.get(key.keyCode) }"
        >
          <div class="ic__meta">
            <span class="ic__label">
              {{ key.label }}
              <FieldHelp
                :label="key.label"
                :content="key.description ?? (key.secret ? '该实例的敏感凭据，保存后不会明文回显。' : '该实例的固定配置值。')"
              />
            </span>
            <span v-if="key.required" class="tag tag--req">必填</span>
            <span v-if="key.secret" class="tag tag--sec">凭据</span>
            <span v-if="key.reserved" class="tag tag--lock" title="被工具代码引用">工具引用</span>
          </div>
          <div class="ic__input">
            <el-select
              v-if="key.valueType === 'BOOL'"
              v-model="instanceConfigValues[key.keyCode]"
              placeholder="选择是或否"
            >
              <el-option label="是" value="true" />
              <el-option label="否" value="false" />
            </el-select>
            <el-input
              v-else
              v-model="instanceConfigValues[key.keyCode]"
              :type="key.secret ? 'password' : 'text'"
              :show-password="key.secret"
              :placeholder="key.placeholder ?? (key.secret ? '填写凭据' : '填写值')"
            />
            <div v-if="instanceConfigIssues.get(key.keyCode)" class="hint hint--bad">
              {{ instanceConfigIssues.get(key.keyCode) }}
            </div>
          </div>
        </div>
      </div>
    </section>

    <template #footer>
      <el-button @click="instanceDialogOpen = false">取消</el-button>
      <el-button type="primary" :disabled="!canSaveInstance" @click="submitInstance">
        保存
      </el-button>
    </template>
  </el-dialog>

  <el-dialog
    v-model="groupDialogOpen"
    :title="editingGroupCode ? '编辑变量分组' : '新增变量分组'"
    width="980px"
    :close-on-click-modal="false"
  >
    <div class="gd">
      <el-form label-position="top">
        <div class="gd__grid">
          <el-form-item v-if="editingGroupCode === null" required :class="{ 'is-error': groupFieldInvalid.groupCode }">
            <template #label>
              <FieldLabel label="分组标识" help="变量分组的稳定系统标识，创建后不可修改。" />
            </template>
            <el-input
              v-model="groupForm.groupCode"
              :disabled="editingGroupCode !== null"
              placeholder="如 k8s / biz"
            />
          </el-form-item>
          <el-form-item required :class="{ 'is-error': groupFieldInvalid.displayName }">
            <template #label>
              <FieldLabel label="分组展示名" help="在环境编辑器和实例管理器中展示的名称。" />
            </template>
            <el-input v-model="groupForm.displayName" placeholder="如 Kubernetes" />
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel label="图标" help="可选的分组识别图标，可使用图标名或简短的视觉符号。" />
            </template>
            <el-input v-model="groupForm.icon" placeholder="图标名或简短符号" />
          </el-form-item>
        </div>
        <el-form-item>
          <template #label>
            <FieldLabel label="说明" help="说明该分组管理的配置类型和适用场景。" />
          </template>
          <el-input
            v-model="groupForm.description"
            type="textarea"
            :rows="2"
            placeholder="请输入说明"
          />
        </el-form-item>
      </el-form>

      <section class="keys">
        <header class="keys__hd">
          <h3 class="keys__ttl">组内键</h3>
          <AppBadge variant="react">{{ groupForm.keys.length }}</AppBadge>
          <el-button class="keys__add" @click="addGroupKey">+ 新增键</el-button>
        </header>

        <div class="kg">
          <div class="kg__hd">
            <span>
              键名
              <FieldHelp label="键名" content="工具读取该配置时使用的稳定键名；被工具引用的键不可修改。" />
            </span>
            <span>
              展示名
              <FieldHelp label="展示名" content="在环境表单中展示给使用者的字段名称。" />
            </span>
            <span>
              类型
              <FieldHelp label="类型" content="决定值按字符串、整数还是布尔值存储和校验。" />
            </span>
            <span>
              必填
              <FieldHelp label="必填" content="开启后缺少该值会记为配置不完整，但不会阻止先保存草稿。" />
            </span>
            <span>
              凭据
              <FieldHelp label="凭据" content="开启后该值会隐藏展示，并按敏感配置处理。" />
            </span>
            <span>操作</span>
          </div>
          <div
            v-for="(key, index) in groupForm.keys"
            :key="key.uid"
            class="kg__row"
            :class="{ 'kg__row--bad': groupKeyIssues.has(index) }"
          >
            <el-input
              v-model="key.keyCode"
              :disabled="key.reserved"
              placeholder="如 serverAddr"
            />
            <el-input v-model="key.label" placeholder="如 集群地址" />
            <el-select v-model="key.valueType">
              <el-option label="字符串" value="STRING" />
              <el-option label="整数" value="INT" />
              <el-option label="布尔" value="BOOL" />
            </el-select>
            <el-switch v-model="key.required" />
            <el-switch v-model="key.secret" />
            <el-button
              link
              type="danger"
              :disabled="key.reserved"
              :title="key.reserved ? '被工具代码引用，不能移除' : '移除这个键'"
              @click="removeGroupKey(key.uid)"
            >
              移除
            </el-button>
            <div v-if="groupKeyIssues.get(index)" class="kg__issue">
              {{ groupKeyIssues.get(index) }}
            </div>
            <div v-else-if="key.reserved" class="kg__issue kg__issue--lock">
              被工具代码引用：键名锁定，不能移除
            </div>
          </div>
          <div v-if="groupForm.keys.length === 0" class="kg__empty">
            <span>还没有键</span>
          </div>
        </div>


      </section>
    </div>

    <template #footer>
      <el-button
        v-if="editingGroupCode"
        type="danger"
        plain
        class="gd__danger"
        :disabled="groupForm.builtin"
        :title="groupForm.builtin ? '内置分组被工具代码引用，不能删除' : '删除分组'"
        @click="confirmDeleteEditingGroup"
      >
        删除分组
      </el-button>
      <el-button @click="groupDialogOpen = false">取消</el-button>
      <el-button
        type="primary"
        :loading="saveGroupMutation.isPending.value"
        :disabled="!canSaveGroup"
        @click="submitGroup"
      >
        保存分组
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
/* ---------- 环境清单 ---------- */

.env-code {
  display: inline-block;
  margin-top: 2px;
  color: var(--t3);
  font-family: var(--mono);
  font-size: 12px;
}
.env-name {
  display: inline-block;
  margin-top: 2px;
  color: var(--t3);
  font-size: 12px;
}

.summary {
  display: flex;
  align-items: center;
  gap: var(--s2);
  min-width: 0;
}
/* ---------- 变量分组 ---------- */

.grp-card {
  margin-top: var(--s6);
}

/* ---------- 分组实例管理 ---------- */

.im__hd {
  display: flex;
  align-items: center;
  gap: var(--s3);
  padding-bottom: var(--s4);
  border-bottom: 1px solid var(--bd-soft);
}
.im__meta {
  display: flex;
  align-items: baseline;
  gap: var(--s2);
  min-width: 0;
  margin-right: auto;
}
.im__name {
  color: var(--t1);
  font-size: 15px;
  font-weight: 600;
}
.im__instance {
  display: flex;
  align-items: baseline;
  gap: var(--s2);
  min-width: 0;
}

/* ---------- 抽屉骨架 ---------- */

.dw {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.dw__hd {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex: 0 0 auto;
  padding-bottom: var(--s4);
  border-bottom: 1px solid var(--bd);
}
.dw__ttl {
  display: flex;
  align-items: center;
  gap: var(--s2);
  min-width: 0;
  margin-right: auto;
}
.dw__ttl h2 {
  margin: 0;
}
.dw__act {
  display: flex;
  align-items: center;
  gap: var(--s2);
  flex: 0 0 auto;
}
.dw__bd {
  flex: 1;
  min-height: 0;
  padding-top: var(--s4);
  padding-bottom: var(--s6);
  overflow: auto;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 var(--s4);
}
.form-grid__wide {
  grid-column: 1 / -1;
}
/* ---------- 变量值 ---------- */

.vars {
  margin-top: var(--s2);
  padding-top: var(--s4);
  border-top: 1px solid var(--bd);
}
.vars__hd {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex-wrap: wrap;
}
.vars__ttl {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
  color: var(--t1);
}
.vars__count {
  color: var(--t3);
  font-size: 12px;
}
.vars__add-group {
  margin-left: auto;
}

.vars__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  margin-top: var(--s4);
  padding: var(--s6) var(--s4);
  border: 1px dashed var(--bd-strong);
  border-radius: var(--r-md);
}
.vars__empty-title {
  color: var(--t2);
  font-size: 13.5px;
  font-weight: 550;
}

.add-form :deep(.el-select) {
  width: 100%;
}
.add-form .hint {
  margin-top: 6px;
}

.vg {
  margin-top: var(--s4);
  padding: var(--s3) var(--s4);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel);
}
.vg__hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s4);
  padding-bottom: var(--s2);
  border-bottom: 1px solid var(--bd-soft);
}
.vg__meta {
  display: flex;
  align-items: baseline;
  gap: var(--s2);
  min-width: 0;
}
.vg__ttl {
  margin: 0;
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
}
.vg__code {
  color: var(--t3);
  font-family: var(--mono);
  font-size: 11.5px;
}
.vg__actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--s2);
  margin-left: auto;
}
.vg__count {
  color: var(--t3);
  font-size: 12px;
  white-space: nowrap;
}

/* ---------- 实例弹窗里的配置值 ---------- */

.ic {
  margin-top: var(--s2);
  padding-top: var(--s4);
  border-top: 1px solid var(--bd);
}
.ic__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.ic__ttl {
  margin: 0;
  color: var(--t1);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
}
.ic__note {
  margin-left: auto;
  color: var(--t3);
  font-size: 12.5px;
}
.ic__empty,
.ic__state {
  padding: var(--s4) 0 var(--s2);
  color: var(--t3);
  font-size: 12.5px;
  text-align: center;
}
.ic__list {
  max-height: 42vh;
  margin-top: var(--s3);
  overflow: auto;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.ic__row {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.4fr);
  gap: var(--s3);
  align-items: start;
  padding: var(--s3) var(--s4);
  border-bottom: 1px solid var(--bd-soft);
}
.ic__row:last-child {
  border-bottom: none;
}
.ic__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding-top: 6px;
}
.ic__label {
  color: var(--t1);
  font-size: 13px;
  font-weight: 550;
}
.ic__code {
  color: var(--t3);
  font-family: var(--mono);
  font-size: 11.5px;
}
.ic__input {
  min-width: 0;
}
.ic__input :deep(.el-select) {
  width: 100%;
}
.ic__row--bad :deep(.el-input__wrapper) {
  box-shadow: 0 0 0 1px var(--red-line) inset;
}

.kg__row--bad :deep(.el-input__wrapper),
.kg__row--bad :deep(.el-select__wrapper) {
  box-shadow: 0 0 0 1px var(--red) inset;
  background-color: var(--red-bg);
}
.tag {
  padding: 0 5px;
  border-radius: var(--r-xs);
  font-size: 10.5px;
  line-height: 16px;
}
.tag--req {
  background: var(--amb-bg);
  color: var(--amb);
}
.tag--sec {
  background: var(--red-bg);
  color: var(--red);
}
.tag--lock {
  background: var(--panel-tint);
  color: var(--t3);
}

.hint--bad {
  color: var(--red);
}

/* ---------- 分组编辑对话框 ---------- */

.gd__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0 var(--s4);
}
.gd__danger {
  margin-right: auto;
}
@media (max-width: 900px) {
  .form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .form-grid__wide {
    grid-column: auto;
  }
}
.keys {
  margin-top: var(--s2);
  padding-top: var(--s4);
  border-top: 1px solid var(--bd);
}
.keys__hd {
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.keys__ttl {
  margin: 0;
  color: var(--t1);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
}
.keys__add {
  margin-left: auto;
}

.kg {
  margin-top: var(--s3);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  overflow: hidden;
}
.kg__hd,
.kg__row {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.1fr) 104px 58px 58px 56px;
  gap: var(--s2);
  align-items: center;
  padding: 8px var(--s3);
}
.kg__hd {
  border-bottom: 1px solid var(--bd);
  background: var(--panel-soft);
  color: var(--t3);
  font-size: 12px;
}
.kg__row {
  border-bottom: 1px solid var(--bd-soft);
}
.kg__row :deep(.el-select) {
  width: 100%;
}
.kg__row:last-child {
  border-bottom: none;
}
.kg__issue {
  grid-column: 1 / -1;
  color: var(--red);
  font-size: 12px;
  line-height: 1.5;
  padding-bottom: 2px;
}
.kg__issue--lock {
  color: var(--t3);
}
.kg__empty {
  padding: var(--s4);
  text-align: center;
}
</style>
