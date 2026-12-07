<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import AppModal from '@/components/AppModal.vue';
import { rbacApi } from '@/api/rbac';
import type {
  AccessView,
  PlatformCode,
  RoleView,
  UserRow,
} from '@/api/types';
import { currentUser } from '@/lib/session';

const props = defineProps<{ platform: PlatformCode }>();

const users = ref<UserRow[]>([]);
const roles = ref<RoleView[]>([]);
const keyword = ref('');
const loading = ref(false);
const saving = ref(false);
const notice = ref('');

const createOpen = ref(false);
const editOpen = ref(false);
const passwordOpen = ref(false);
const membershipOpen = ref(false);
const editing = ref<UserRow | null>(null);
const selected = ref<UserRow | null>(null);
const access = ref<AccessView | null>(null);
const membershipRoleCodes = ref<string[]>([]);

const createForm = reactive({
  username: '',
  displayName: '',
  password: '',
  role: 'VIEWER',
});
const editForm = reactive({ displayName: '', status: 1 });
const passwordForm = reactive({ password: '' });

const isSuperAdmin = computed(() => currentUser.value?.role === 'SUPER_ADMIN');
const personnelPermissions = computed(
  () => currentUser.value?.platformPermissions?.personnel ?? [],
);
const canManageUsers = computed(
  () => isSuperAdmin.value || personnelPermissions.value.includes('user:manage'),
);
const canManageMembership = computed(
  () => isSuperAdmin.value
    || personnelPermissions.value.includes('platform_member:manage'),
);
const canManageRoles = computed(
  () => isSuperAdmin.value
    || (currentUser.value?.platformPermissions?.[props.platform] ?? [])
      .includes('access:role:manage'),
);

const filteredUsers = computed(() => {
  const needle = keyword.value.trim().toLowerCase();
  if (!needle) return users.value;
  return users.value.filter((user) =>
    [user.username, user.displayName, user.role]
      .some((value) => value.toLowerCase().includes(needle)),
  );
});

const isMember = computed(
  () => access.value?.platforms.includes(props.platform) ?? false,
);

async function load(): Promise<void> {
  loading.value = true;
  notice.value = '';
  try {
    users.value = await rbacApi.listUsers();
    if (canManageRoles.value) {
      roles.value = await rbacApi.listRoles(props.platform);
    } else {
      roles.value = [];
    }
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    loading.value = false;
  }
}

function openCreate(): void {
  notice.value = '';
  Object.assign(createForm, {
    username: '',
    displayName: '',
    password: '',
    role: 'VIEWER',
  });
  createOpen.value = true;
}

async function submitCreate(): Promise<void> {
  notice.value = '';
  if (!createForm.username.trim() || createForm.password.length < 8) {
    notice.value = '用户名不能为空，初始密码至少 8 位';
    return;
  }
  saving.value = true;
  try {
    await rbacApi.createUser({
      username: createForm.username.trim(),
      displayName: createForm.displayName.trim() || createForm.username.trim(),
      password: createForm.password,
      role: createForm.role,
    });
    createOpen.value = false;
    await load();
    notice.value = '用户已创建';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

function openEdit(user: UserRow): void {
  notice.value = '';
  editing.value = user;
  Object.assign(editForm, {
    displayName: user.displayName,
    status: user.status,
  });
  editOpen.value = true;
}

async function submitEdit(): Promise<void> {
  if (!editing.value) return;
  notice.value = '';
  saving.value = true;
  try {
    await rbacApi.updateUser(editing.value.id, {
      displayName: editForm.displayName.trim(),
      status: editForm.status,
    });
    editOpen.value = false;
    await load();
    notice.value = '用户信息已更新';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

function openPassword(user: UserRow): void {
  notice.value = '';
  editing.value = user;
  passwordForm.password = '';
  passwordOpen.value = true;
}

async function submitPassword(): Promise<void> {
  notice.value = '';
  if (!editing.value || passwordForm.password.length < 8) {
    notice.value = '密码至少 8 位';
    return;
  }
  saving.value = true;
  try {
    await rbacApi.resetPassword(editing.value.id, passwordForm.password);
    passwordOpen.value = false;
    notice.value = '密码已重置，权限版本已推进';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

async function openMembership(user: UserRow): Promise<void> {
  selected.value = user;
  membershipOpen.value = true;
  loading.value = true;
  notice.value = '';
  try {
    if (canManageRoles.value) {
      roles.value = await rbacApi.listRoles(props.platform);
    }
    access.value = await rbacApi.userAccess(user.id, props.platform);
    membershipRoleCodes.value = [
      ...(access.value.platformRoles[props.platform] ?? []),
    ];
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    loading.value = false;
  }
}

async function saveMembership(): Promise<void> {
  if (!selected.value) return;
  saving.value = true;
  notice.value = '';
  try {
    const wasMember = isMember.value;
    if (wasMember) {
      access.value = await rbacApi.setMemberRoles(
        selected.value.id,
        props.platform,
        membershipRoleCodes.value,
      );
    } else {
      await rbacApi.grantMembership(
        selected.value.id,
        props.platform,
        membershipRoleCodes.value,
      );
      access.value = await rbacApi.userAccess(selected.value.id, props.platform);
    }
    membershipRoleCodes.value = [
      ...(access.value.platformRoles[props.platform] ?? []),
    ];
    notice.value = wasMember ? '平台角色已更新' : '已加入平台';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

async function removeMembership(): Promise<void> {
  if (!selected.value) return;
  if (!window.confirm(`确认移除 ${selected.value.displayName} 的 ${props.platform} 平台成员身份？`)) {
    return;
  }
  saving.value = true;
  try {
    await rbacApi.removeMembership(selected.value.id, props.platform);
    access.value = await rbacApi.userAccess(selected.value.id, props.platform);
    membershipRoleCodes.value = [];
    notice.value = '平台成员已移除';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

async function removeUser(user: UserRow): Promise<void> {
  if (!window.confirm(`确认删除用户 ${user.displayName}？其平台成员、角色绑定和登录票会一并清理。`)) {
    return;
  }
  notice.value = '';
  try {
    await rbacApi.deleteUser(user.id);
    await load();
    notice.value = '用户已删除';
  } catch (error) {
    notice.value = messageOf(error);
  }
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('zh-CN', { hour12: false });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function globalRoleLabel(role: string): string {
  const labels: Record<string, string> = {
    SUPER_ADMIN: '超级管理员',
    ADMIN: '全局管理员',
    VIEWER: '普通用户',
  };
  return labels[role] ?? '普通用户';
}

watch(
  () => props.platform,
  () => {
    membershipOpen.value = false;
    void load();
  },
);

onMounted(load);
</script>

<template>
  <section class="rbac-header">
    <div>
      <h1>用户与平台成员</h1>
    </div>
    <div class="rbac-actions">
      <label class="search-box">
        <span>搜索用户</span>
        <input v-model="keyword" type="search" placeholder="用户名、姓名或全局角色" />
      </label>
      <button v-if="canManageUsers" class="btn btn--primary" type="button" @click="openCreate">
        新建用户
      </button>
    </div>
  </section>

  <p v-if="notice" class="notice" role="status">{{ notice }}</p>

  <section class="rbac-card">
    <div class="rbac-card__hd">
      <span>全局用户</span>
      <em>{{ filteredUsers.length }} / {{ users.length }}</em>
    </div>
    <div v-if="loading" class="loading">正在加载用户…</div>
    <div v-else class="table-wrap user-table-wrap">
      <table class="rbac-table user-table">
        <thead>
          <tr>
            <th>用户</th>
            <th>全局身份</th>
            <th>状态</th>
            <th>创建时间</th>
            <th class="right">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="user in filteredUsers" :key="user.id">
            <td>
              <div class="user-cell">
                <span class="user-cell__av">{{ user.displayName.slice(0, 1).toUpperCase() }}</span>
                <span><b>{{ user.displayName }}</b></span>
              </div>
            </td>
            <td data-label="全局身份"><span class="tag-chip">{{ globalRoleLabel(user.role) }}</span></td>
            <td data-label="状态">
              <span class="state" :class="user.status === 1 ? 'state--ok' : 'state--off'">
                {{ user.status === 1 ? '启用' : '禁用' }}
              </span>
            </td>
            <td class="mono muted" data-label="创建时间">{{ formatTime(user.createdAt) }}</td>
            <td class="right action-cell" data-label="操作">
              <button class="btn btn--text" type="button" @click="openMembership(user)">
                平台权限
              </button>
              <button v-if="canManageUsers" class="btn btn--text" type="button" @click="openEdit(user)">
                编辑
              </button>
              <button v-if="canManageUsers" class="btn btn--text" type="button" @click="openPassword(user)">
                重置密码
              </button>
              <button v-if="canManageUsers" class="btn btn--text danger-text" type="button" @click="removeUser(user)">
                删除
              </button>
            </td>
          </tr>
          <tr v-if="!filteredUsers.length">
            <td colspan="5" class="empty-cell">没有匹配的用户</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <AppModal :open="createOpen" title="新建全局用户" @close="createOpen = false">
    <form class="form-stack" @submit.prevent="submitCreate">
      <p v-if="notice" class="notice" role="alert">{{ notice }}</p>
      <div class="form-cols">
        <label class="field">
          <span class="field__label">用户名 *</span>
          <input v-model="createForm.username" class="input" autocomplete="off" placeholder="3-64 位字母或数字" />
        </label>
        <label class="field">
          <span class="field__label">显示名</span>
          <input v-model="createForm.displayName" class="input" autocomplete="off" placeholder="留空则使用用户名" />
        </label>
      </div>
      <label class="field">
        <span class="field__label">初始密码 *</span>
        <input v-model="createForm.password" class="input" type="password" autocomplete="new-password" />
      </label>
      <label class="field">
        <span class="field__label">全局身份</span>
        <select v-model="createForm.role" class="input">
          <option value="VIEWER">普通用户</option>
          <option v-if="isSuperAdmin" value="ADMIN">全局管理员</option>
          <option v-if="isSuperAdmin" value="SUPER_ADMIN">超级管理员</option>
        </select>
      </label>
      <p class="hint">创建后请为用户分配平台角色。</p>
    </form>
    <template #footer>
      <button class="btn btn--ghost" type="button" @click="createOpen = false">取消</button>
      <button class="btn btn--primary" type="button" :disabled="saving" @click="submitCreate">
        {{ saving ? '创建中…' : '创建用户' }}
      </button>
    </template>
  </AppModal>

  <AppModal :open="editOpen" title="编辑用户" @close="editOpen = false">
    <form class="form-stack" @submit.prevent="submitEdit">
      <p v-if="notice" class="notice" role="alert">{{ notice }}</p>
      <label class="field">
        <span class="field__label">显示名</span>
        <input v-model="editForm.displayName" class="input" />
      </label>
      <label class="field">
        <span class="field__label">账号状态</span>
        <select v-model="editForm.status" class="input">
          <option :value="1">启用</option>
          <option :value="0">禁用</option>
        </select>
      </label>
    </form>
    <template #footer>
      <button class="btn btn--ghost" type="button" @click="editOpen = false">取消</button>
      <button class="btn btn--primary" type="button" :disabled="saving" @click="submitEdit">
        {{ saving ? '保存中…' : '保存' }}
      </button>
    </template>
  </AppModal>

  <AppModal :open="passwordOpen" title="重置密码" @close="passwordOpen = false">
    <p v-if="notice" class="notice" role="alert">{{ notice }}</p>
    <label class="field">
      <span class="field__label">为 {{ editing?.displayName }} 设置新密码 *</span>
      <input v-model="passwordForm.password" class="input" type="password" autocomplete="new-password" />
    </label>
    <p class="hint">重置后用户需要重新登录。</p>
    <template #footer>
      <button class="btn btn--ghost" type="button" @click="passwordOpen = false">取消</button>
      <button class="btn btn--primary" type="button" :disabled="saving" @click="submitPassword">
        {{ saving ? '重置中…' : '确认重置' }}
      </button>
    </template>
  </AppModal>

  <AppModal
    :open="membershipOpen"
    :title="`${selected?.displayName ?? ''} · 平台权限`"
    wide
    @close="membershipOpen = false"
  >
    <div class="membership-head">
      <div>
        <span class="tag-chip">当前平台</span>
        <h3>{{ isMember ? '当前平台成员' : '尚未加入该平台' }}</h3>
      </div>
      <span class="state" :class="isMember ? 'state--ok' : 'state--off'">
        {{ isMember ? '已加入' : '未加入' }}
      </span>
    </div>

    <p v-if="notice" class="notice" role="status">{{ notice }}</p>

    <fieldset v-if="canManageRoles" class="role-picker">
      <legend>平台角色</legend>
      <label v-for="role in roles.filter((item) => item.status === 1)" :key="role.id">
        <input v-model="membershipRoleCodes" type="checkbox" :value="role.code" />
        <span>
          <b>{{ role.name }}</b>
          <em>{{ role.permissions.length }} 项权限</em>
        </span>
      </label>
      <p v-if="!roles.length" class="hint">当前平台还没有可用角色。</p>
    </fieldset>
    <p v-else class="notice notice--info">当前账号只能查看成员关系，不能分配角色。</p>

    <dl v-if="access" class="access-summary">
      <div>
        <dt>平台</dt>
        <dd>{{ access.platforms.length ? access.platforms.join(' / ') : '无' }}</dd>
      </div>
      <div>
        <dt>当前权限</dt>
        <dd>{{ access.platformPermissions[platform]?.length ?? 0 }} 项</dd>
      </div>
    </dl>

    <template #footer>
      <button class="btn btn--ghost" type="button" @click="membershipOpen = false">关闭</button>
      <button
        v-if="isMember && canManageMembership"
        class="btn btn--danger"
        type="button"
        :disabled="saving"
        @click="removeMembership"
      >
        移除成员
      </button>
      <button
        v-if="canManageRoles && (isMember || canManageMembership)"
        class="btn btn--primary"
        type="button"
        :disabled="saving"
        @click="saveMembership"
      >
        {{ saving ? '保存中…' : isMember ? '保存角色' : '加入平台' }}
      </button>
    </template>
  </AppModal>
</template>
