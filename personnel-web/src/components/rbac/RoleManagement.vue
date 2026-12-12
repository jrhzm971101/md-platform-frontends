<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import AppModal from '@/components/AppModal.vue';
import { rbacApi } from '@/api/rbac';
import type {
  PermissionView,
  PlatformCode,
  RoleView,
} from '@/api/types';
import { currentUser } from '@/lib/session';
import { PLATFORM_CODES, platformLabel } from '@/lib/platformLabels';

const roles = ref<RoleView[]>([]);
const keyword = ref('');
const loading = ref(false);
const loadError = ref('');
const saving = ref(false);
const notice = ref('');
const modalOpen = ref(false);
const editing = ref<RoleView | null>(null);
const detailOpen = ref(false);
const detailRole = ref<RoleView | null>(null);
const permissionOpen = ref(false);
const permissionRole = ref<RoleView | null>(null);
const permissionLoading = ref(false);
const permissionOptions = ref<PermissionView[]>([]);
const permissionIds = ref<number[]>([]);

const form = reactive({
  platform: 'personnel' as PlatformCode,
  name: '',
  code: '',
  description: '',
  enabled: true,
});

const isSuperAdmin = computed(() => currentUser.value?.role === 'SUPER_ADMIN');
const readablePlatforms = computed(() =>
  PLATFORM_CODES.filter((platform) => canReadPlatform(platform)),
);
const manageablePlatforms = computed(() =>
  PLATFORM_CODES.filter((platform) => canManagePlatform(platform)),
);
const canManageAny = computed(() => manageablePlatforms.value.length > 0);

function permissionsOn(platform: PlatformCode): string[] {
  return currentUser.value?.platformPermissions?.[platform] ?? [];
}

function canReadPlatform(platform: PlatformCode): boolean {
  return isSuperAdmin.value
    || permissionsOn(platform).includes('access:role:manage')
    || permissionsOn(platform).includes('access:member:read');
}

function canManagePlatform(platform: PlatformCode): boolean {
  return isSuperAdmin.value
    || permissionsOn(platform).includes('access:role:manage');
}

function sortRoles(rows: RoleView[]): RoleView[] {
  return [...rows].sort((left, right) =>
    PLATFORM_CODES.indexOf(left.platform) - PLATFORM_CODES.indexOf(right.platform)
    || left.id - right.id,
  );
}

const filteredRoles = computed(() => {
  const needle = keyword.value.trim().toLowerCase();
  if (!needle) return roles.value;
  return roles.value.filter((role) =>
    [
      role.name,
      role.code,
      role.description ?? '',
      platformLabel(role.platform),
    ].some((value) => value.toLowerCase().includes(needle)),
  );
});

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  notice.value = '';
  try {
    const results = await Promise.allSettled(
      readablePlatforms.value.map((platform) => rbacApi.listRoles(platform)),
    );
    const rows = results.flatMap((result) =>
      result.status === 'fulfilled' ? result.value : [],
    );
    if (!rows.length && readablePlatforms.value.length > 0
      && results.every((result) => result.status === 'rejected')) {
      const firstFailure = results.find(
        (result): result is PromiseRejectedResult => result.status === 'rejected',
      );
      throw firstFailure?.reason;
    }
    roles.value = sortRoles(rows);
  } catch (error) {
    loadError.value = messageOf(error);
  } finally {
    loading.value = false;
  }
}

function openCreate(): void {
  editing.value = null;
  Object.assign(form, {
    platform: manageablePlatforms.value[0] ?? 'personnel',
    name: '',
    code: '',
    description: '',
    enabled: true,
  });
  notice.value = '';
  modalOpen.value = true;
}

function openEdit(role: RoleView): void {
  if (!canManagePlatform(role.platform)) return;
  editing.value = role;
  Object.assign(form, {
    platform: role.platform,
    name: role.name,
    code: role.code,
    description: role.description ?? '',
    enabled: role.status === 1,
  });
  notice.value = '';
  modalOpen.value = true;
}

function openDetail(role: RoleView): void {
  detailRole.value = role;
  detailOpen.value = true;
}

async function openPermissionDefinition(role: RoleView): Promise<void> {
  if (!canManagePlatform(role.platform)) return;
  permissionRole.value = role;
  permissionOpen.value = true;
  permissionLoading.value = true;
  permissionIds.value = role.permissions.map((permission) => permission.id);
  notice.value = '';
  try {
    permissionOptions.value = await rbacApi.listPermissions(role.platform);
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    permissionLoading.value = false;
  }
}

async function save(): Promise<void> {
  if (!form.name.trim() || !form.code.trim()) {
    notice.value = '角色名称和角色标识不能为空';
    return;
  }
  if (!canManagePlatform(form.platform)) {
    notice.value = '当前账号没有该平台的角色管理权限';
    return;
  }
  saving.value = true;
  notice.value = '';
  try {
    const payload = {
      platform: form.platform,
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      description: form.description.trim(),
      permissionIds: editing.value
        ? editing.value.permissions.map((permission) => permission.id)
        : [],
      enabled: form.enabled,
    };
    if (editing.value) {
      await rbacApi.updateRole(editing.value.id, payload);
    } else {
      await rbacApi.createRole(payload);
    }
    modalOpen.value = false;
    await load();
    notice.value = editing.value ? '角色已更新' : '角色已创建';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

async function savePermissions(): Promise<void> {
  if (!permissionRole.value || !canManagePlatform(permissionRole.value.platform)) {
    return;
  }
  saving.value = true;
  notice.value = '';
  try {
    const updated = await rbacApi.setRolePermissions(
      permissionRole.value.id,
      permissionIds.value,
    );
    roles.value = sortRoles(
      roles.value.map((role) => role.id === updated.id ? updated : role),
    );
    if (detailRole.value?.id === updated.id) detailRole.value = updated;
    permissionRole.value = updated;
    permissionOpen.value = false;
    notice.value = '角色权限已更新';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

async function remove(role: RoleView): Promise<void> {
  if (!canManagePlatform(role.platform)) return;
  if (!window.confirm(`确认删除角色 ${role.name}？仍分配给用户的角色不能删除。`)) return;
  try {
    await rbacApi.deleteRole(role.id);
    await load();
    notice.value = '角色已删除';
  } catch (error) {
    notice.value = messageOf(error);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function permissionTypeLabel(type: PermissionView['type']): string {
  return type === 'menu' ? '菜单' : type === 'button' ? '按钮' : '接口';
}

onMounted(load);
</script>

<template>
  <section class="rbac-header">
    <div>
      <h1>角色管理</h1>
    </div>
    <div class="rbac-actions">
      <label class="search-box">
        <span>搜索角色</span>
        <input v-model="keyword" type="search" placeholder="角色名称、平台或说明" />
      </label>
      <button v-if="canManageAny" class="btn btn--primary" type="button" @click="openCreate">
        新建角色
      </button>
    </div>
  </section>

  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <p v-if="!canManageAny" class="notice notice--info">
    当前账号只能查看角色，不能修改角色或权限组合。
  </p>

  <section class="rbac-card">
    <div class="rbac-card__hd">
      <span>全部平台角色</span>
      <em>{{ filteredRoles.length }} / {{ roles.length }}</em>
    </div>
    <div v-if="loading" class="loading" role="status">正在加载角色…</div>
    <div v-else-if="loadError" class="load-error" role="alert">
      <p>{{ loadError }}</p>
      <button class="btn btn--ghost" type="button" @click="load">重新加载</button>
    </div>
    <div v-else class="table-wrap role-table-wrap">
      <table class="rbac-table role-table">
        <thead>
          <tr>
            <th scope="col">角色</th>
            <th scope="col">平台</th>
            <th scope="col">来源</th>
            <th scope="col">状态</th>
            <th scope="col" class="right">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="role in filteredRoles" :key="role.id">
            <td>
              <div class="role-cell">
                <div class="role-cell__main">
                  <b>{{ role.name }}</b>
                  <em>{{ role.description || '暂无角色说明' }}</em>
                </div>
              </div>
            </td>
            <td data-label="平台">
              <span class="tag-chip">{{ platformLabel(role.platform) }}</span>
            </td>
            <td data-label="来源">{{ role.builtIn ? '内置' : '自定义' }}</td>
            <td data-label="状态">
              <span class="state" :class="role.status === 1 ? 'state--ok' : 'state--off'">
                {{ role.status === 1 ? '启用' : '禁用' }}
              </span>
            </td>
            <td class="right action-cell" data-label="操作">
              <button class="btn btn--text" type="button" @click="openDetail(role)">
                详情
              </button>
              <button
                v-if="canManagePlatform(role.platform)"
                class="btn btn--text"
                type="button"
                @click="openPermissionDefinition(role)"
              >
                权限定义
              </button>
              <button
                v-if="canManagePlatform(role.platform)"
                class="btn btn--text"
                type="button"
                @click="openEdit(role)"
              >
                配置
              </button>
              <button
                v-if="canManagePlatform(role.platform) && !role.builtIn"
                class="btn btn--text danger-text"
                type="button"
                @click="remove(role)"
              >
                删除
              </button>
            </td>
          </tr>
          <tr v-if="!filteredRoles.length">
            <td colspan="5" class="empty-cell">
              {{ keyword.trim() ? '没有匹配的角色' : '暂无角色' }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <AppModal
    :open="modalOpen"
    :title="editing ? '配置角色' : '新建角色'"
    wide
    @close="modalOpen = false"
  >
    <form class="form-stack" @submit.prevent="save">
      <p v-if="notice" class="notice" role="alert">{{ notice }}</p>
      <label class="field">
        <span class="field__label">所属平台 *</span>
        <select v-model="form.platform" class="input" :disabled="Boolean(editing)">
          <option
            v-for="platform in manageablePlatforms"
            :key="platform"
            :value="platform"
          >
            {{ platformLabel(platform) }}
          </option>
        </select>
      </label>
      <div class="form-cols" :class="{ 'form-cols--single': Boolean(editing) }">
        <label class="field">
          <span class="field__label">角色名称 *</span>
          <input v-model="form.name" class="input" placeholder="例如：运营审批员" />
        </label>
        <label class="field">
          <span class="field__label">角色标识 *</span>
          <input
            v-model="form.code"
            class="input"
            :disabled="Boolean(editing)"
            placeholder="例如：OPS_APPROVER"
          />
        </label>
      </div>
      <label class="field">
        <span class="field__label">角色说明</span>
        <textarea v-model="form.description" class="input input--area" rows="3" />
      </label>
      <label class="field">
        <span class="field__label">状态</span>
        <select v-model="form.enabled" class="input" :disabled="editing?.builtIn">
          <option :value="true">启用</option>
          <option :value="false">禁用</option>
        </select>
      </label>
      <p class="hint">保存角色后，可在“权限定义”中为该角色配置所属平台的权限。</p>
    </form>
    <template #footer>
      <button class="btn btn--ghost" type="button" @click="modalOpen = false">取消</button>
      <button class="btn btn--primary" type="button" :disabled="saving" @click="save">
        {{ saving ? '保存中…' : '保存角色' }}
      </button>
    </template>
  </AppModal>

  <AppModal
    :open="detailOpen"
    title="角色详情"
    wide
    @close="detailOpen = false"
  >
    <template v-if="detailRole">
      <div class="detail-head">
        <div>
          <span class="tag-chip">{{ platformLabel(detailRole.platform) }}</span>
          <h3>{{ detailRole.name }}</h3>
          <p>{{ detailRole.description || '暂无角色说明' }}</p>
        </div>
        <span class="state" :class="detailRole.status === 1 ? 'state--ok' : 'state--off'">
          {{ detailRole.status === 1 ? '启用' : '禁用' }}
        </span>
      </div>
      <div class="detail-permissions">
        <div class="detail-permissions__hd">
          <b>已绑定权限</b>
          <span>{{ detailRole.permissions.length }} 项</span>
        </div>
        <div v-if="detailRole.permissions.length" class="chips">
          <span
            v-for="permission in detailRole.permissions"
            :key="permission.id"
            class="tag-chip"
          >
            {{ permission.name }}
          </span>
        </div>
        <p v-else class="hint">该角色尚未绑定权限。</p>
      </div>
    </template>
    <template #footer>
      <button class="btn btn--ghost" type="button" @click="detailOpen = false">关闭</button>
    </template>
  </AppModal>

  <AppModal
    :open="permissionOpen"
    :title="permissionRole ? `${permissionRole.name} · 权限定义` : '权限定义'"
    wide
    @close="permissionOpen = false"
  >
    <div v-if="permissionRole" class="permission-role-head">
      <span class="tag-chip">{{ platformLabel(permissionRole.platform) }}</span>
      <p class="hint">仅可选择该角色所属平台的权限。</p>
    </div>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <div v-if="permissionLoading" class="loading" role="status">正在加载权限…</div>
    <fieldset v-else class="permission-picker">
      <legend>权限组合</legend>
      <label v-for="permission in permissionOptions" :key="permission.id">
        <input
          v-model="permissionIds"
          type="checkbox"
          :value="permission.id"
          :disabled="permission.status !== 1 && !permissionIds.includes(permission.id)"
        />
        <span>
          <b>{{ permission.name }}</b>
          <em>{{ permissionTypeLabel(permission.type) }}</em>
        </span>
      </label>
      <p v-if="!permissionOptions.length" class="hint">当前平台还没有可用权限。</p>
    </fieldset>
    <template #footer>
      <button class="btn btn--ghost" type="button" @click="permissionOpen = false">取消</button>
      <button
        class="btn btn--primary"
        type="button"
        :disabled="saving || permissionLoading"
        @click="savePermissions"
      >
        {{ saving ? '保存中…' : '保存权限' }}
      </button>
    </template>
  </AppModal>
</template>
