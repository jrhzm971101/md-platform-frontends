<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import AppModal from '@/components/AppModal.vue';
import { rbacApi } from '@/api/rbac';
import type {
  PermissionView,
  PlatformCode,
  RoleView,
} from '@/api/types';
import { currentUser } from '@/lib/session';

const props = defineProps<{ platform: PlatformCode }>();

const roles = ref<RoleView[]>([]);
const permissions = ref<PermissionView[]>([]);
const keyword = ref('');
const loading = ref(false);
const saving = ref(false);
const notice = ref('');
const modalOpen = ref(false);
const editing = ref<RoleView | null>(null);

const form = reactive({
  name: '',
  code: '',
  description: '',
  enabled: true,
  permissionIds: [] as number[],
});

const isSuperAdmin = computed(() => currentUser.value?.role === 'SUPER_ADMIN');
const canManage = computed(
  () => isSuperAdmin.value
    || (currentUser.value?.platformPermissions?.[props.platform] ?? [])
      .includes('access:role:manage'),
);

const filteredRoles = computed(() => {
  const needle = keyword.value.trim().toLowerCase();
  if (!needle) return roles.value;
  return roles.value.filter((role) =>
    [role.name, role.code, role.description ?? '']
      .some((value) => value.toLowerCase().includes(needle)),
  );
});

const permissionGroups = computed(() => {
  const groups = new Map<string, PermissionView[]>();
  for (const permission of permissions.value) {
    const key = permission.code.split(':')[0] || 'other';
    groups.set(key, [...(groups.get(key) ?? []), permission]);
  }
  return [...groups.entries()];
});

async function load(): Promise<void> {
  loading.value = true;
  notice.value = '';
  try {
    [roles.value, permissions.value] = await Promise.all([
      rbacApi.listRoles(props.platform),
      rbacApi.listPermissions(props.platform),
    ]);
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    loading.value = false;
  }
}

function openCreate(): void {
  editing.value = null;
  Object.assign(form, {
    name: '',
    code: '',
    description: '',
    enabled: true,
    permissionIds: [],
  });
  modalOpen.value = true;
}

function openEdit(role: RoleView): void {
  editing.value = role;
  Object.assign(form, {
    name: role.name,
    code: role.code,
    description: role.description ?? '',
    enabled: role.status === 1,
    permissionIds: role.permissions.map((permission) => permission.id),
  });
  modalOpen.value = true;
}

async function save(): Promise<void> {
  if (!form.name.trim() || !form.code.trim()) {
    notice.value = '角色名称和编码不能为空';
    return;
  }
  saving.value = true;
  notice.value = '';
  try {
    const payload = {
      platform: props.platform,
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      description: form.description.trim(),
      permissionIds: form.permissionIds,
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

async function remove(role: RoleView): Promise<void> {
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

watch(
  () => props.platform,
  () => {
    modalOpen.value = false;
    void load();
  },
);

onMounted(load);
</script>

<template>
  <section class="rbac-header">
    <div>
      <p class="rbac-kicker">ROLE CATALOG</p>
      <h1>角色管理</h1>
      <p>角色属于单一平台，权限取并集。内置角色不能删除或禁用，自定义角色可维护。</p>
    </div>
    <div class="rbac-actions">
      <label class="search-box">
        <span>搜索角色</span>
        <input v-model="keyword" type="search" placeholder="角色名称、编码或说明" />
      </label>
      <button v-if="canManage" class="btn btn--primary" type="button" @click="openCreate">
        新建角色
      </button>
    </div>
  </section>

  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <p v-if="!canManage" class="notice notice--info">当前账号只能查看角色，不能修改角色和权限组合。</p>

  <section class="rbac-card">
    <div class="rbac-card__hd">
      <span>{{ platform }} 平台角色</span>
      <em>{{ filteredRoles.length }} / {{ roles.length }}</em>
    </div>
    <div v-if="loading" class="loading">正在加载角色…</div>
    <div v-else class="role-list">
      <article v-for="role in filteredRoles" :key="role.id" class="role-row">
        <div class="role-row__main">
          <span class="role-row__mark">{{ role.builtIn ? 'B' : 'C' }}</span>
          <div>
            <h3>{{ role.name }}</h3>
            <p>{{ role.description || '暂无角色说明' }}</p>
          </div>
        </div>
        <div class="role-row__meta">
          <span class="tag-chip mono">{{ role.code }}</span>
          <span class="tag-chip">{{ role.builtIn ? '内置' : '自定义' }}</span>
          <span class="state" :class="role.status === 1 ? 'state--ok' : 'state--off'">
            {{ role.status === 1 ? '启用' : '禁用' }}
          </span>
        </div>
        <details class="role-row__perms">
          <summary>{{ role.permissions.length }} 项权限</summary>
          <div class="chips">
            <span v-for="permission in role.permissions" :key="permission.id" class="tag-chip mono">
              {{ permission.code }}
            </span>
            <span v-if="!role.permissions.length" class="muted">未分配权限</span>
          </div>
        </details>
        <div v-if="canManage" class="role-row__actions">
          <button class="btn btn--text" type="button" @click="openEdit(role)">配置</button>
          <button
            v-if="!role.builtIn"
            class="btn btn--text danger-text"
            type="button"
            @click="remove(role)"
          >
            删除
          </button>
        </div>
      </article>
      <p v-if="!filteredRoles.length" class="loading">当前平台还没有可展示的角色</p>
    </div>
  </section>

  <AppModal
    :open="modalOpen"
    :title="editing ? '配置角色' : '新建角色'"
    wide
    @close="modalOpen = false"
  >
    <form class="form-stack" @submit.prevent="save">
      <div class="form-cols">
        <label class="field">
          <span class="field__label">角色名称 *</span>
          <input v-model="form.name" class="input" placeholder="例如：运营审批员" />
        </label>
        <label class="field">
          <span class="field__label">角色编码 *</span>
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

      <fieldset class="permission-picker">
        <legend>权限组合</legend>
        <section v-for="[group, items] in permissionGroups" :key="group">
          <h3>{{ group }}</h3>
          <label v-for="permission in items" :key="permission.id">
            <input
              v-model="form.permissionIds"
              type="checkbox"
              :value="permission.id"
              :disabled="permission.status !== 1"
            />
            <span><b>{{ permission.name }}</b><em>{{ permission.code }}</em></span>
          </label>
        </section>
      </fieldset>
      <p class="hint">调整角色权限后，所有绑定该角色的用户权限版本都会递增。</p>
    </form>
    <template #footer>
      <button class="btn btn--ghost" type="button" @click="modalOpen = false">取消</button>
      <button class="btn btn--primary" type="button" :disabled="saving" @click="save">
        {{ saving ? '保存中…' : '保存角色' }}
      </button>
    </template>
  </AppModal>
</template>
