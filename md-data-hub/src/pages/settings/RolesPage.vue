<script setup lang="ts">
/*
 * 角色权限：维护角色与权限点分配。
 *
 * 权限树只提交叶子节点。父节点（如「告警与监控」）只是分组标题，
 * 不是真实的权限点 —— 把父节点也存进 perms 会让后端判权时多出一堆
 * 永远匹配不上的 key，看起来「配了权限」实际不生效。
 *
 * Admin 这类持有 '*' 的角色不走权限树：'*' 是「全部权限」的通配，
 * 一旦用树把它展开成 14 个具体 key，以后新增权限点就得回来补勾，
 * 反而更容易漏。所以这类角色在表单里锁住，只允许改说明。
 */
import { computed, nextTick, reactive, ref } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import { createRole, deleteRole, fetchRbac, updateRole, type RoleInput } from '@/api/roles';
import { queryKeys } from '@/lib/queryKeys';
import { formatDate } from '@/lib/format';
import { roleLabel } from '@/lib/session';
import { usePerms } from '@/app/usePerms';
import type { PermissionNode, Role } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';

const queryClient = useQueryClient();
const { can } = usePerms();
const editable = computed(() => can('system.rbac'));

const { data, isLoading } = useQuery({ queryKey: queryKeys.roles, queryFn: fetchRbac });

const roles = computed(() => data.value?.roles ?? []);
const permissionTree = computed<PermissionNode[]>(() => data.value?.permissionTree ?? []);
const allKeys = computed(() => data.value?.allPermissionKeys ?? []);

const leafKeys = computed(
  () => new Set(permissionTree.value.flatMap((node) => (node.children ?? []).map((child) => child.key))),
);

/** 权限 key → 中文名，用于表格里列出「这个角色能做什么」。 */
const permLabel = computed(() => {
  const map = new Map<string, string>();
  for (const node of permissionTree.value) {
    for (const child of node.children ?? []) map.set(child.key, child.label);
  }
  return map;
});

/* ---------------- 筛选 ---------------- */
const kind = ref<'all' | 'builtin' | 'custom'>('all');
const keyword = ref('');

const kindChips = computed(() => [
  { key: 'all', label: '全部角色', count: roles.value.length },
  { key: 'builtin', label: '内置', count: roles.value.filter((item) => item.builtin).length },
  { key: 'custom', label: '自定义', count: roles.value.filter((item) => !item.builtin).length },
]);

const visible = computed(() => {
  const text = keyword.value.trim().toLowerCase();
  return roles.value.filter((item) => {
    if (kind.value === 'builtin' && !item.builtin) return false;
    if (kind.value === 'custom' && item.builtin) return false;
    if (!text) return true;
    return `${item.name} ${item.desc}`.toLowerCase().includes(text);
  });
});

const isFiltered = computed(() => Boolean(keyword.value || kind.value !== 'all'));

function reset() {
  kind.value = 'all';
  keyword.value = '';
}

/** 全部权限：'*' 通配，表格里不逐个列权限点，只标一个徽标。 */
const isSuperuser = (role: Role) => role.perms.includes('*');

const permCount = (role: Role) => (isSuperuser(role) ? allKeys.value.length : role.perms.length);

const permLabels = (role: Role) =>
  isSuperuser(role)
    ? ['全部权限']
    : role.perms.map((key) => permLabel.value.get(key) ?? key);

/* ---------------- 编辑弹窗 ---------------- */
const dialogOpen = ref(false);
const editing = ref<Role | null>(null);
const treeRef = ref();

const form = reactive<RoleInput>({ name: '', desc: '', perms: [] });

/** Superuser 角色在表单里锁住权限树：见文件头说明。 */
const lockedSuperuser = computed(() => Boolean(editing.value && isSuperuser(editing.value)));

/**
 * 只回填叶子节点。
 * el-tree 会根据子节点的勾选状态自动推导父节点的全选/半选，
 * 手动把父 key 也 setChecked 会让「选了一个子项」的父节点变成全选。
 */
function syncTree() {
  const keys = form.perms.filter((key) => leafKeys.value.has(key));
  treeRef.value?.setCheckedKeys(keys, false);
}

function openCreate() {
  editing.value = null;
  Object.assign(form, { name: '', desc: '', perms: [] });
  dialogOpen.value = true;
  nextTick(syncTree);
}

function openEdit(role: Role) {
  editing.value = role;
  Object.assign(form, { name: role.name, desc: role.desc, perms: [...role.perms] });
  dialogOpen.value = true;
  nextTick(syncTree);
}

function toggleAllPerms() {
  if (!treeRef.value) return;
  if (treeRef.value.getCheckedKeys(true).length === allKeys.value.length) {
    treeRef.value.setCheckedKeys([], false);
  } else {
    treeRef.value.setCheckedKeys([...allKeys.value], false);
  }
}

/** 权限树勾选变化：getCheckedKeys(true) 只取叶子，正是要提交的口径。 */
function onTreeCheck() {
  if (lockedSuperuser.value) return;
  form.perms = treeRef.value?.getCheckedKeys(true) ?? [];
}

const saveMutation = useMutation({
  mutationFn: () => {
    // 锁住的通配角色保持 '*'，不写入权限树勾出来的具体 key
    const perms = lockedSuperuser.value ? ['*'] : [...form.perms];
    return editing.value
      ? updateRole(editing.value.name, { name: form.name, desc: form.desc, perms })
      : createRole({ name: form.name.trim(), desc: form.desc, perms });
  },
  onSuccess: (role) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.roles });
    queryClient.invalidateQueries({ queryKey: queryKeys.accounts });
    ElMessage.success(`角色「${role.name}」已保存`);
    dialogOpen.value = false;
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

function save() {
  if (!form.name.trim()) {
    ElMessage.warning('请填写角色名');
    return;
  }
  if (!lockedSuperuser.value && form.perms.length === 0) {
    ElMessage.warning('至少勾选一个权限点');
    return;
  }
  saveMutation.mutate();
}

/* ---------------- 删除 ---------------- */
const removeMutation = useMutation({
  mutationFn: (name: string) => deleteRole(name),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.roles });
    queryClient.invalidateQueries({ queryKey: queryKeys.accounts });
    ElMessage.success('角色已删除');
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

async function remove(role: Role) {
  try {
    await ElMessageBox.confirm(
      role.builtin
        ? `「${role.name}」是内置角色，不允许删除。可以先复制成一个自定义角色再调整权限。`
        : `删除后绑定该角色的 ${role.accountCount} 个账号会失去这部分权限，需要重新分配角色。`,
      `删除角色「${role.name}」`,
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    );
    removeMutation.mutate(role.name);
  } catch {
    // 用户取消
  }
}
</script>

<template>
  <PageHeader
    title="角色权限"
    subtitle="管理角色与权限组合。"
  >
    <template #actions>
      <el-button :disabled="!editable" type="primary" @click="openCreate">新增角色</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total: roles.length, noun: '个角色' }">
    <template #chips>
      <FilterChips v-model="kind" :items="kindChips" label="角色类型" />
    </template>

    <FilterField label="关键字" width="260px">
      <el-input v-model="keyword" clearable placeholder="角色名 / 说明" />
    </FilterField>

    <template #actions>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
    </template>
  </FilterBar>

  <TableCard title="角色列表" :count="visible.length" :loading="isLoading">
    <EmptyState
      v-if="visible.length === 0"
      inset
      title="没有符合条件的角色"
      hint="换个类型或关键字再看；也可以新建一个自定义角色。"
    >
      <template #action>
        <el-button :disabled="!editable" type="primary" @click="openCreate">新增角色</el-button>
      </template>
    </EmptyState>

    <el-table v-else :data="visible">
      <el-table-column label="角色" min-width="180">
        <template #default="{ row }">
          <div class="row inline">
            <span class="strong">{{ roleLabel(row.name) }}</span>
            <AppBadge :variant="row.builtin ? 'pri' : 'off'">
              {{ row.builtin ? '内置' : '自定义' }}
            </AppBadge>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="说明" min-width="260">
        <template #default="{ row }"><span class="muted">{{ row.desc || '—' }}</span></template>
      </el-table-column>

      <el-table-column label="权限点" width="110" align="right">
        <template #default="{ row }">
          <span class="mono strong">{{ permCount(row) }}</span>
          <span class="hint"> / {{ allKeys.length }}</span>
        </template>
      </el-table-column>

      <el-table-column label="权限范围" width="140">
        <template #default="{ row }">
          <el-popover placement="left" :width="320" trigger="click">
            <template #reference>
              <button
                type="button"
                class="meta-summary"
                :aria-label="`查看角色 ${roleLabel(row.name)} 的权限明细`"
              >
                <span>{{ isSuperuser(row) ? '全部权限' : `${permCount(row)} 项` }}</span>
              </button>
            </template>
            <div class="perm-pop">
              <span
                v-for="label in permLabels(row)"
                :key="label"
                class="tag-chip"
              >
                {{ label }}
              </span>
            </div>
          </el-popover>
        </template>
      </el-table-column>

      <el-table-column label="绑定账号" width="100" align="right">
        <template #default="{ row }">
          <span class="mono" :class="{ zero: row.accountCount === 0 }">{{ row.accountCount }}</span>
        </template>
      </el-table-column>

      <el-table-column label="更新时间" width="116">
        <template #default="{ row }">
          <span class="mono muted">{{ formatDate(row.updatedAt) }}</span>
        </template>
      </el-table-column>

      <el-table-column label="操作" width="136" fixed="right">
        <template #default="{ row }">
          <div class="ops">
            <el-button text :disabled="!editable" @click="openEdit(row)">编辑</el-button>
            <el-button text class="danger" :disabled="!editable || row.builtin" @click="remove(row)">
              删除
            </el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <template #footer>
      内置角色是对外承诺的权限边界，只能改说明与权限构成、不能删除；权限点为 0 的自定义角色是还没被分配的存量角色。
    </template>
  </TableCard>

  <el-dialog
    v-model="dialogOpen"
    :title="editing ? `编辑角色「${roleLabel(editing.name)}」` : '新增角色'"
    width="560px"
    top="6vh"
  >
    <div class="dlg">
      <FilterField label="角色名" width="100%">
        <el-input v-model="form.name" :disabled="Boolean(editing)" placeholder="例如：风控、运营、数据" />
      </FilterField>
      <p v-if="editing" class="hint dlg__tip">角色名是唯一标识，创建后不可修改。</p>

      <FilterField label="说明" width="100%">
        <el-input
          v-model="form.desc"
          type="textarea"
          :rows="2"
          placeholder="一句话说清这个角色负责什么、能看到哪些数据"
        />
      </FilterField>

      <div class="perms-box">
        <div class="perms-box__hd">
          <span class="strong">权限点</span>
          <span class="hint">
            <template v-if="lockedSuperuser">该角色拥有全部权限（*），不支持按权限点裁剪</template>
            <template v-else>已选 {{ form.perms.length }} / {{ allKeys.length }}</template>
          </span>
          <el-button v-if="!lockedSuperuser" text class="spacer-right" @click="toggleAllPerms">
            全选 / 全不选
          </el-button>
        </div>

        <div v-if="lockedSuperuser" class="note perms-box__lock">
          「{{ roleLabel(editing?.name ?? '') }}」持有通配权限 <b>*</b>：新增权限点会自动生效，无需回来补勾。
          要保持这个语义就不能展开成具体权限点，否则以后每加一个权限都会漏配。
        </div>

        <el-tree
          ref="treeRef"
          :data="permissionTree"
          node-key="key"
          show-checkbox
          default-expand-all
          :props="{ label: 'label', children: 'children' }"
          class="tree"
          :class="{ 'tree--locked': lockedSuperuser }"
          @check="onTreeCheck"
        >
          <template #default="{ data: node }">
            <span class="tree__node">
              <span :class="{ 'tree__node--group': !node.desc }">{{ node.label }}</span>
              <span v-if="node.desc" class="tree__desc">{{ node.desc }}</span>
            </span>
          </template>
        </el-tree>
      </div>
    </div>

    <template #footer>
      <el-button @click="dialogOpen = false">取消</el-button>
      <el-button type="primary" :loading="saveMutation.isPending.value" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.dlg {
  display: flex;
  flex-direction: column;
  gap: var(--s4);
}
.dlg__tip {
  margin: calc(-1 * var(--s3)) 0 0;
}
.perm-pop {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s2);
  max-height: 280px;
  overflow: auto;
}
.zero {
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
.ops .danger.is-disabled {
  color: var(--t3);
}

.perms-box {
  padding-top: var(--s4);
  border-top: 1px solid var(--bd-soft);
}
.perms-box__hd {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-bottom: var(--s3);
}
.spacer-right {
  margin-left: auto;
}
.perms-box__lock {
  margin-bottom: var(--s3);
}
.tree {
  max-height: 340px;
  overflow: auto;
  padding: var(--s2) var(--s3);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
/*
 * 锁住的通配角色：只禁掉勾选框，树本身仍然可以滚动查看。
 * el-tree 没有 disabled 属性，整树禁用得靠 CSS。
 */
.tree--locked :deep(.el-checkbox) {
  pointer-events: none;
}
.tree--locked :deep(.el-tree-node__content) {
  cursor: default;
}
.tree__node {
  display: flex;
  align-items: baseline;
  gap: var(--s2);
  min-width: 0;
}
/* 分组标题（无 desc）用主色，权限点用正文色：一眼分清「分类」和「可授予项」 */
.tree__node--group {
  font-weight: 600;
  color: var(--t1);
}
.tree__desc {
  color: var(--t3);
  font-size: 12px;
  line-height: 1.5;
}
</style>
