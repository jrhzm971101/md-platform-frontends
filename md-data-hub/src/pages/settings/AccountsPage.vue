<script setup lang="ts">
/*
 * 账号管理：账号的新增、编辑、启停、批量删除与角色绑定。
 *
 * 两处刻意做成「后端拦、前端也提示」：
 *   - 不能停用/删除当前登录账号（否则会把自己锁在门外）；
 *   - 停用与删除是两件事：停用保留账号与角色绑定，删除是彻底移除。
 * 前端只做前置提示，真正的拦截在 api 层，避免绕过 UI 直接调接口。
 */
import { computed, reactive, ref } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  createAccount,
  deleteAccounts,
  fetchAccounts,
  toggleAccount,
  updateAccount,
  type AccountInput,
} from '@/api/accounts';
import { fetchRbac } from '@/api/roles';
import { queryKeys } from '@/lib/queryKeys';
import { formatDate } from '@/lib/format';
import { currentLogin, roleLabel } from '@/lib/session';
import { usePerms } from '@/app/usePerms';
import type { Account } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import TableCard from '@/components/ui/TableCard.vue';
import MetricCard from '@/components/ui/MetricCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import StatusDot from '@/components/ui/StatusDot.vue';

const queryClient = useQueryClient();
const { can, setCurrentLogin: switchLogin } = usePerms();
const editable = computed(() => can('system.account'));

const { data, isLoading } = useQuery({ queryKey: queryKeys.accounts, queryFn: fetchAccounts });
const rbacQuery = useQuery({ queryKey: queryKeys.roles, queryFn: fetchRbac });

const list = computed(() => data.value ?? []);
const roleOptions = computed(() => (rbacQuery.data.value?.roles ?? []).map((item) => item.name));

/* ---------------- 概览 ---------------- */
const activeCount = computed(() => list.value.filter((item) => item.status === 'ACTIVE').length);
const disabledCount = computed(() => list.value.filter((item) => item.status === 'DISABLED').length);

/** 30 天没登录过：离职 / 交接后没回收的账号通常藏在这一档里。 */
const staleCount = computed(
  () =>
    list.value.filter(
      (item) => !item.lastLoginAt || Date.now() - Date.parse(item.lastLoginAt) > 30 * 86_400_000,
    ).length,
);

/* ---------------- 筛选 ---------------- */
const status = ref<'all' | Account['status']>('all');
const role = ref('');
const keyword = ref('');

const statusChips = computed(() => [
  { key: 'all', label: '全部状态', count: list.value.length },
  { key: 'ACTIVE', label: '已启用', count: activeCount.value },
  { key: 'DISABLED', label: '已停用', count: disabledCount.value },
]);

const visible = computed(() => {
  const text = keyword.value.trim().toLowerCase();
  return list.value.filter((item) => {
    if (status.value !== 'all' && item.status !== status.value) return false;
    if (role.value && !item.roles.includes(role.value)) return false;
    if (!text) return true;
    return `${item.login} ${item.name} ${item.email} ${item.roles.join(' ')}`
      .toLowerCase()
      .includes(text);
  });
});

const isFiltered = computed(() => Boolean(keyword.value || role.value || status.value !== 'all'));

function reset() {
  status.value = 'all';
  role.value = '';
  keyword.value = '';
}

/* ---------------- 多选与批量删除 ---------------- */
const selected = ref<Account[]>([]);

/** 当前登录账号与已停用账号不参与批量删除，避免误删掉自己或重复操作。 */
const selectable = computed(() =>
  visible.value.filter((item) => item.login !== currentLogin.value),
);
const allSelected = computed(
  () => selectable.value.length > 0 && selected.value.length === selectable.value.length,
);

function toggleAll(checked: boolean) {
  selected.value = checked ? [...selectable.value] : [];
}

function toggleRow(row: Account, checked: boolean) {
  if (checked) selected.value = [...selected.value, row];
  else selected.value = selected.value.filter((item) => item.login !== row.login);
}

// 切筛选后旧的选择可能已经不在列表里，清掉以免批量操作打空
function onFilterChange() {
  selected.value = [];
}

const removeMutation = useMutation({
  mutationFn: (logins: string[]) => deleteAccounts(logins),
  onSuccess: (count) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.accounts });
    queryClient.invalidateQueries({ queryKey: queryKeys.roles });
    ElMessage.success(`已删除 ${count} 个账号`);
    selected.value = [];
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

async function removeSelected() {
  const logins = selected.value.map((item) => item.login);
  try {
    await ElMessageBox.confirm(
      `将删除 ${logins.length} 个账号：${logins.join('、')}。删除后这些账号立刻无法登录，操作会记入审计。`,
      '批量删除账号',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    );
    removeMutation.mutate(logins);
  } catch {
    // 用户取消
  }
}

/* ---------------- 启停 ---------------- */
const togglingLogin = ref<string | null>(null);

const toggleMutation = useMutation({
  mutationFn: ({ login, next }: { login: string; next: Account['status'] }) =>
    toggleAccount(login, next),
  onMutate: ({ login }) => {
    togglingLogin.value = login;
  },
  onSuccess: (account) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.accounts });
    ElMessage.success(
      `账号 ${account.login} 已${account.status === 'ACTIVE' ? '启用' : '停用'}`,
    );
  },
  onError: (error: Error) => ElMessage.error(error.message),
  onSettled: () => {
    togglingLogin.value = null;
  },
});

/* ---------------- 新增 / 编辑 ---------------- */
const dialogOpen = ref(false);
const editing = ref<Account | null>(null);

const form = reactive<AccountInput>({ login: '', name: '', email: '', roles: [] });

function openCreate() {
  editing.value = null;
  Object.assign(form, { login: '', name: '', email: '', roles: [] });
  dialogOpen.value = true;
}

function openEdit(account: Account) {
  editing.value = account;
  Object.assign(form, {
    login: account.login,
    name: account.name,
    email: account.email,
    roles: [...account.roles],
  });
  dialogOpen.value = true;
}

const saveMutation = useMutation({
  mutationFn: () =>
    editing.value
      ? updateAccount(editing.value.login, { ...form, roles: [...form.roles] })
      : createAccount({ ...form, roles: [...form.roles] }),
  onSuccess: (account) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.accounts });
    queryClient.invalidateQueries({ queryKey: queryKeys.roles });
    ElMessage.success(`账号 ${account.login} 已保存`);
    dialogOpen.value = false;
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

function save() {
  if (!form.login.trim()) {
    ElMessage.warning('请填写登录名');
    return;
  }
  if (!/^[a-z0-9._-]{2,32}$/.test(form.login.trim())) {
    ElMessage.warning('登录名只能用 2~32 位小写字母、数字、点、下划线或短横线');
    return;
  }
  if (!form.name.trim()) {
    ElMessage.warning('请填写姓名');
    return;
  }
  if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
    ElMessage.warning('邮箱格式不正确');
    return;
  }
  if (form.roles.length === 0) {
    ElMessage.warning('至少绑定一个角色');
    return;
  }
  saveMutation.mutate();
}

/** 切换当前登录账号：这一页是唯一有「以某账号身份看系统」需求的地方。 */
function impersonate(account: Account) {
  switchLogin(account.login);
  ElMessage.success(`已切换为 ${account.name}（${account.login}）`);
}
</script>

<template>
  <PageHeader
    title="账号管理"
    subtitle="管理账号、角色与访问状态。"
  >
    <template #actions>
      <el-button :disabled="!editable" type="primary" @click="openCreate">新增账号</el-button>
    </template>
  </PageHeader>

  <div class="grid-metrics mb">
    <MetricCard
      label="账号总数"
      :value="String(list.length)"
      :badge="{ text: `${roleOptions.length} 个角色`, variant: 'neutral' }"
      footer="含已停用账号"
    />
    <MetricCard
      label="启用中"
      :value="String(activeCount)"
      :badge="{ text: '可登录', variant: activeCount > 0 ? 'ok' : 'off' }"
      footer="能进入控制台并按其角色取数"
    />
    <MetricCard
      label="已停用"
      :value="String(disabledCount)"
      :badge="{ text: disabledCount > 0 ? '待回收' : '无', variant: disabledCount > 0 ? 'warn' : 'ok' }"
      footer="角色绑定仍在，重新启用即可恢复"
    />
    <MetricCard
      label="30 天未登录"
      :value="String(staleCount)"
      :badge="{ text: staleCount > 0 ? '建议复核' : '正常', variant: staleCount > 0 ? 'warn' : 'ok' }"
      footer="离职交接后未回收的账号多在这一档"
    />
  </div>

  <FilterBar :result="{ count: visible.length, total: list.length, noun: '个账号' }">
    <template #chips>
      <FilterChips v-model="status" :items="statusChips" label="账号状态" @update:model-value="onFilterChange" />
    </template>

    <FilterField label="关键字" width="240px">
      <el-input v-model="keyword" clearable placeholder="登录名 / 姓名 / 邮箱" @input="onFilterChange" />
    </FilterField>
    <FilterField label="角色" width="180px">
      <el-select v-model="role" clearable placeholder="全部角色" @change="onFilterChange">
        <el-option v-for="item in roleOptions" :key="item" :label="roleLabel(item)" :value="item" />
      </el-select>
    </FilterField>

    <template #actions>
      <el-button :disabled="selected.length === 0" @click="removeSelected">
        批量删除<template v-if="selected.length">（{{ selected.length }}）</template>
      </el-button>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
    </template>
  </FilterBar>

  <TableCard title="账号列表" :count="visible.length" :loading="isLoading">
    <EmptyState
      v-if="visible.length === 0"
      inset
      title="没有符合条件的账号"
      hint="换个角色或清空关键字再看；新同事入职时可以从右上角新增账号。"
    >
      <template #action>
        <el-button :disabled="!editable" type="primary" @click="openCreate">新增账号</el-button>
      </template>
    </EmptyState>

    <el-table v-else :data="visible">
      <el-table-column width="48" class-name="col-check" label-class-name="col-check">
        <template #header>
          <el-checkbox
            :model-value="allSelected"
            :indeterminate="selected.length > 0 && !allSelected"
            :disabled="selectable.length === 0"
            @change="(v: any) => toggleAll(Boolean(v))"
          />
        </template>
        <template #default="{ row }">
          <el-checkbox
            :model-value="selected.some((item) => item.login === row.login)"
            :disabled="row.login === currentLogin"
            @change="(v: any) => toggleRow(row, Boolean(v))"
          />
        </template>
      </el-table-column>

      <el-table-column label="登录名" width="144">
        <template #default="{ row }">
          <div class="row inline">
            <span class="mono strong">{{ row.login }}</span>
            <AppBadge v-if="row.login === currentLogin" variant="pri">当前</AppBadge>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="姓名" width="116">
        <template #default="{ row }"><span>{{ row.name }}</span></template>
      </el-table-column>

      <el-table-column label="邮箱" min-width="220">
        <template #default="{ row }">
          <span class="mono muted ellip">{{ row.email || '—' }}</span>
        </template>
      </el-table-column>

      <el-table-column label="角色" width="160">
        <template #default="{ row }">
          <button
            type="button"
            class="meta-summary"
            :aria-label="`查看或修改账号 ${row.login} 的角色`"
            @click.stop="openEdit(row)"
          >
            <span>{{ row.roles.length }} 个角色</span>
          </button>
        </template>
      </el-table-column>

      <el-table-column label="状态" width="92">
        <template #default="{ row }">
          <span class="row inline">
            <StatusDot :tone="row.status === 'ACTIVE' ? 'ok' : 'wait'" />
            {{ row.status === 'ACTIVE' ? '已启用' : '已停用' }}
          </span>
        </template>
      </el-table-column>

      <el-table-column label="最近登录" width="128">
        <template #default="{ row }">
          <span v-if="row.lastLoginAt">{{ formatDate(row.lastLoginAt) }}</span>
          <span v-else class="dim">从未登录</span>
        </template>
      </el-table-column>

      <el-table-column label="创建时间" width="112">
        <template #default="{ row }"><span class="mono muted">{{ formatDate(row.createdAt) }}</span></template>
      </el-table-column>

      <el-table-column label="启用" width="72">
        <template #default="{ row }">
          <el-switch
            :model-value="row.status === 'ACTIVE'"
            :disabled="!editable || togglingLogin === row.login || row.login === currentLogin"
            @update:model-value="
              (v: any) => toggleMutation.mutate({ login: row.login, next: v ? 'ACTIVE' : 'DISABLED' })
            "
          />
        </template>
      </el-table-column>

      <el-table-column label="操作" width="160" fixed="right">
        <template #default="{ row }">
          <div class="ops">
            <el-button text :disabled="!editable" @click="openEdit(row)">编辑</el-button>
            <el-button text :disabled="row.login === currentLogin" @click="impersonate(row)">
              切换登录
            </el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <template #footer>
      不能停用或删除当前登录账号，也不能把自己从批量删除里选中 —— 需要回收自己的权限时请用其他管理员账号操作。
    </template>
  </TableCard>

  <el-dialog
    v-model="dialogOpen"
    :title="editing ? `编辑账号 ${editing.login}` : '新增账号'"
    width="520px"
  >
    <div class="dlg">
      <FilterField label="登录名" width="100%">
        <el-input
          v-model="form.login"
          :disabled="Boolean(editing)"
          placeholder="小写字母 / 数字 / 点 / 下划线 / 短横线"
        />
      </FilterField>
      <p v-if="editing" class="hint dlg__tip">登录名是账号的唯一标识，创建后不可修改。</p>

      <FilterField label="姓名" width="100%">
        <el-input v-model="form.name" placeholder="真实姓名，会议与审计里展示" />
      </FilterField>

      <FilterField label="邮箱" width="100%">
        <el-input v-model="form.email" placeholder="用于接收告警与报表" />
      </FilterField>

      <FilterField label="绑定角色" width="100%">
        <el-select
          v-model="form.roles"
          multiple
          collapse-tags
          :max-collapse-tags="0"
          collapse-tags-tooltip
          placeholder="至少一个角色"
        >
          <el-option v-for="item in roleOptions" :key="item" :label="roleLabel(item)" :value="item" />
        </el-select>
      </FilterField>
      <p class="hint dlg__tip">账号权限是所绑角色权限的并集，多绑不会互相覆盖。</p>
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
.ellip {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: inline-block;
  max-width: 100%;
}
.dim {
  color: var(--t3);
}
.ops {
  display: flex;
  align-items: center;
  gap: 2px;
}
</style>
