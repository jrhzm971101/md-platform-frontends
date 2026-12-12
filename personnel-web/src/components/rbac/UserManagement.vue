<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import AppModal from '@/components/AppModal.vue';
import { rbacApi } from '@/api/rbac';
import type {
  AccessView,
  PlatformCode,
  RoleView,
  UserRow,
} from '@/api/types';
import { currentUser } from '@/lib/session';
import { PLATFORM_CODES, platformLabel } from '@/lib/platformLabels';

const users = ref<UserRow[]>([]);
const accessByUser = ref<Record<number, AccessView>>({});
const rolesByPlatform = ref<Partial<Record<PlatformCode, RoleView[]>>>({});
const keyword = ref('');
const loading = ref(false);
const loadError = ref('');
const saving = ref(false);
const modalLoading = ref(false);
const notice = ref('');

const createOpen = ref(false);
const editOpen = ref(false);
const passwordOpen = ref(false);
const roleDefinitionOpen = ref(false);
const editing = ref<UserRow | null>(null);
const selected = ref<UserRow | null>(null);
const access = ref<AccessView | null>(null);
const selectedPlatform = ref<PlatformCode>('personnel');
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
const readablePlatforms = computed(() =>
  PLATFORM_CODES.filter((platform) => canReadRolesOn(platform)),
);
const isMember = computed(
  () => access.value?.platforms.includes(selectedPlatform.value) ?? false,
);
const selectedPlatformRoles = computed(
  () => rolesByPlatform.value[selectedPlatform.value] ?? [],
);
const selectedPlatformPermissionCount = computed(
  () => access.value?.platformPermissions[selectedPlatform.value]?.length ?? 0,
);
const canEditSelectedRoles = computed(
  () =>
    isMember.value
      ? canManageRolesOn(selectedPlatform.value)
      : canManageMembership.value && canReadRolesOn(selectedPlatform.value),
);

function permissionsOn(platform: PlatformCode): string[] {
  return currentUser.value?.platformPermissions?.[platform] ?? [];
}

function canReadRolesOn(platform: PlatformCode): boolean {
  return isSuperAdmin.value
    || permissionsOn(platform).includes('access:role:manage')
    || permissionsOn(platform).includes('access:member:read');
}

function canManageRolesOn(platform: PlatformCode): boolean {
  return isSuperAdmin.value
    || permissionsOn(platform).includes('access:role:manage');
}

function roleName(platform: PlatformCode, code: string): string {
  return rolesByPlatform.value[platform]?.find((role) => role.code === code)?.name
    ?? '已绑定角色';
}

function roleBindings(userId: number): Array<{
  key: string;
  platform: PlatformCode;
  code: string;
  name: string;
}> {
  const userAccess = accessByUser.value[userId];
  if (!userAccess) return [];
  return PLATFORM_CODES.flatMap((platform) =>
    (userAccess.platformRoles[platform] ?? []).map((code) => ({
      key: `${platform}:${code}`,
      platform,
      code,
      name: roleName(platform, code),
    })),
  );
}

const filteredUsers = computed(() => {
  const needle = keyword.value.trim().toLowerCase();
  if (!needle) return users.value;
  return users.value.filter((user) => {
    const roleText = roleBindings(user.id)
      .map((role) => `${platformLabel(role.platform)} ${role.name}`)
      .join(' ');
    return [user.username, user.displayName, user.role, roleText]
      .some((value) => value.toLowerCase().includes(needle));
  });
});

async function loadAllRoles(): Promise<void> {
  const results = await Promise.allSettled(
    readablePlatforms.value.map(async (platform) => {
      const rows = await rbacApi.listRoles(platform);
      return [platform, rows] as const;
    }),
  );
  const next: Partial<Record<PlatformCode, RoleView[]>> = {};
  for (const result of results) {
    if (result.status === 'fulfilled') {
      next[result.value[0]] = result.value[1];
    }
  }
  rolesByPlatform.value = next;
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  notice.value = '';
  try {
    const rows = await rbacApi.listUsers();
    const entries = await Promise.all(
      rows.map(async (user) =>
        [user.id, await rbacApi.userAccess(user.id)] as const),
    );
    users.value = rows;
    accessByUser.value = Object.fromEntries(entries);
    await loadAllRoles();
  } catch (error) {
    loadError.value = messageOf(error);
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

async function ensurePlatformRoles(platform: PlatformCode): Promise<void> {
  if (rolesByPlatform.value[platform] || !canReadRolesOn(platform)) return;
  const rows = await rbacApi.listRoles(platform);
  rolesByPlatform.value = {
    ...rolesByPlatform.value,
    [platform]: rows,
  };
}

function syncMembershipCodes(): void {
  membershipRoleCodes.value = [
    ...(access.value?.platformRoles[selectedPlatform.value] ?? []),
  ];
}

async function openRoleDefinition(user: UserRow): Promise<void> {
  selected.value = user;
  roleDefinitionOpen.value = true;
  notice.value = '';
  modalLoading.value = true;
  try {
    const nextAccess = await rbacApi.userAccess(user.id);
    access.value = nextAccess;
    accessByUser.value = {
      ...accessByUser.value,
      [user.id]: nextAccess,
    };
    selectedPlatform.value =
      PLATFORM_CODES.find((platform) => nextAccess.platforms.includes(platform))
      ?? 'personnel';
    syncMembershipCodes();
    await ensurePlatformRoles(selectedPlatform.value);
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    modalLoading.value = false;
  }
}

async function changePlatform(event: Event): Promise<void> {
  selectedPlatform.value = (event.target as HTMLSelectElement).value as PlatformCode;
  syncMembershipCodes();
  notice.value = '';
  modalLoading.value = true;
  try {
    await ensurePlatformRoles(selectedPlatform.value);
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    modalLoading.value = false;
  }
}

async function saveMembership(): Promise<void> {
  if (!selected.value || !canEditSelectedRoles.value) return;
  saving.value = true;
  notice.value = '';
  try {
    const wasMember = isMember.value;
    if (wasMember) {
      access.value = await rbacApi.setMemberRoles(
        selected.value.id,
        selectedPlatform.value,
        membershipRoleCodes.value,
      );
    } else {
      await rbacApi.grantMembership(
        selected.value.id,
        selectedPlatform.value,
        membershipRoleCodes.value,
      );
      access.value = await rbacApi.userAccess(selected.value.id);
    }
    accessByUser.value = {
      ...accessByUser.value,
      [selected.value.id]: access.value,
    };
    syncMembershipCodes();
    notice.value = wasMember ? '平台角色已更新' : '已加入平台';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

async function removeMembership(): Promise<void> {
  if (!selected.value) return;
  const target = `${selected.value.displayName} 的${platformLabel(selectedPlatform.value)}角色`;
  if (!window.confirm(`确认移除 ${target}？`)) return;
  saving.value = true;
  notice.value = '';
  try {
    await rbacApi.removeMembership(selected.value.id, selectedPlatform.value);
    access.value = await rbacApi.userAccess(selected.value.id);
    accessByUser.value = {
      ...accessByUser.value,
      [selected.value.id]: access.value,
    };
    syncMembershipCodes();
    notice.value = '平台角色已移除';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

async function removeUser(user: UserRow): Promise<void> {
  if (!window.confirm(`确认删除用户 ${user.displayName}？其平台角色和登录票会一并清理。`)) {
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

onMounted(load);
</script>

<template>
  <section class="rbac-header">
    <div>
      <h1>用户与角色</h1>
    </div>
    <div class="rbac-actions">
      <label class="search-box">
        <span>搜索用户</span>
        <input v-model="keyword" type="search" placeholder="用户名、姓名、全局身份或平台角色" />
      </label>
      <button v-if="canManageUsers" class="btn btn--primary" type="button" @click="openCreate">
        新建用户
      </button>
    </div>
  </section>

  <p v-if="notice" class="notice" role="status">{{ notice }}</p>

  <section class="rbac-card">
    <div class="rbac-card__hd">
      <span>全部用户</span>
      <em>{{ filteredUsers.length }} / {{ users.length }}</em>
    </div>
    <div v-if="loading" class="loading" role="status">正在加载用户和角色…</div>
    <div v-else-if="loadError" class="load-error" role="alert">
      <p>{{ loadError }}</p>
      <button class="btn btn--ghost" type="button" @click="load">重新加载</button>
    </div>
    <div v-else class="table-wrap user-table-wrap">
      <table class="rbac-table user-table">
        <thead>
          <tr>
            <th scope="col">用户</th>
            <th scope="col">全局身份</th>
            <th scope="col">平台角色</th>
            <th scope="col">状态</th>
            <th scope="col">创建时间</th>
            <th scope="col" class="right">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="user in filteredUsers" :key="user.id">
            <td>
              <div class="user-cell">
                <span class="user-cell__av">{{ user.displayName.slice(0, 1).toUpperCase() }}</span>
                <span>
                  <b>{{ user.displayName }}</b>
                  <em>{{ user.username }}</em>
                </span>
              </div>
            </td>
            <td data-label="全局身份">
              <span class="tag-chip">{{ globalRoleLabel(user.role) }}</span>
            </td>
            <td data-label="平台角色">
              <div v-if="roleBindings(user.id).length" class="user-role-list">
                <span
                  v-for="binding in roleBindings(user.id)"
                  :key="binding.key"
                  class="user-role"
                >
                  <small>{{ platformLabel(binding.platform) }}</small>
                  <span>{{ binding.name }}</span>
                </span>
              </div>
              <span v-else class="muted">未绑定角色</span>
            </td>
            <td data-label="状态">
              <span class="state" :class="user.status === 1 ? 'state--ok' : 'state--off'">
                {{ user.status === 1 ? '启用' : '禁用' }}
              </span>
            </td>
            <td class="mono muted" data-label="创建时间">{{ formatTime(user.createdAt) }}</td>
            <td class="right action-cell" data-label="操作">
              <button class="btn btn--text" type="button" @click="openRoleDefinition(user)">
                角色定义
              </button>
              <button v-if="canManageUsers" class="btn btn--text" type="button" @click="openEdit(user)">
                编辑
              </button>
              <button v-if="canManageUsers" class="btn btn--text" type="button" @click="openPassword(user)">
                重置密码
              </button>
              <button
                v-if="canManageUsers"
                class="btn btn--text danger-text"
                type="button"
                @click="removeUser(user)"
              >
                删除
              </button>
            </td>
          </tr>
          <tr v-if="!filteredUsers.length">
            <td colspan="6" class="empty-cell">
              {{ keyword.trim() ? '没有匹配的用户' : '暂无用户' }}
            </td>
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
      <p class="hint">创建后可通过“角色定义”为用户分配各平台角色。</p>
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
    :open="roleDefinitionOpen"
    :title="`${selected?.displayName ?? ''} · 角色定义`"
    wide
    @close="roleDefinitionOpen = false"
  >
    <div class="membership-head">
      <div>
        <span class="tag-chip">用户角色</span>
        <h3>{{ selected?.displayName }}</h3>
        <p class="hint">{{ selected?.username }}</p>
      </div>
      <span class="state" :class="isMember ? 'state--ok' : 'state--off'">
        {{ isMember ? '已加入平台' : '未加入平台' }}
      </span>
    </div>

    <label class="field role-platform-field">
      <span class="field__label">选择平台</span>
      <select
        class="input"
        :value="selectedPlatform"
        :disabled="modalLoading || saving"
        @change="changePlatform"
      >
        <option
          v-for="platform in PLATFORM_CODES"
          :key="platform"
          :value="platform"
        >
          {{ platformLabel(platform) }}
        </option>
      </select>
    </label>

    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <div v-if="modalLoading" class="loading" role="status">正在加载平台角色…</div>

    <fieldset
      v-else
      class="role-picker"
      :disabled="!canEditSelectedRoles || saving"
    >
      <legend>{{ platformLabel(selectedPlatform) }}角色</legend>
      <label
        v-for="role in selectedPlatformRoles.filter((item) => item.status === 1)"
        :key="role.id"
      >
        <input v-model="membershipRoleCodes" type="checkbox" :value="role.code" />
        <span>
          <b>{{ role.name }}</b>
          <em>{{ role.description || `${role.permissions.length} 项权限` }}</em>
        </span>
      </label>
      <p v-if="!selectedPlatformRoles.length" class="hint">
        当前平台还没有可用角色。
      </p>
    </fieldset>

    <p v-if="!modalLoading && !canEditSelectedRoles" class="notice notice--info">
      {{ isMember ? '当前账号只能查看该平台角色，不能修改绑定。' : '当前账号没有加入该平台或分配角色的权限。' }}
    </p>

    <dl v-if="access" class="access-summary">
      <div>
        <dt>已加入平台</dt>
        <dd>{{ access.platforms.length ? access.platforms.map(platformLabel).join(' / ') : '无' }}</dd>
      </div>
      <div>
        <dt>当前平台权限</dt>
        <dd>{{ selectedPlatformPermissionCount }} 项</dd>
      </div>
    </dl>

    <template #footer>
      <button class="btn btn--ghost" type="button" @click="roleDefinitionOpen = false">关闭</button>
      <button
        v-if="isMember && canManageMembership"
        class="btn btn--danger"
        type="button"
        :disabled="saving"
        @click="removeMembership"
      >
        移除平台角色
      </button>
      <button
        v-if="canEditSelectedRoles"
        class="btn btn--primary"
        type="button"
        :disabled="saving || modalLoading"
        @click="saveMembership"
      >
        {{ saving ? '保存中…' : isMember ? '保存角色' : '加入平台并绑定' }}
      </button>
    </template>
  </AppModal>
</template>
