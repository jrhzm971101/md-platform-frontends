<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import AppModal from '@/components/AppModal.vue';
import { rbacApi } from '@/api/rbac';
import type {
  PermissionView,
  PlatformCode,
} from '@/api/types';
import { currentUser } from '@/lib/session';

const props = defineProps<{ platform: PlatformCode }>();

const permissions = ref<PermissionView[]>([]);
const keyword = ref('');
const loading = ref(false);
const saving = ref(false);
const notice = ref('');
const modalOpen = ref(false);
const editing = ref<PermissionView | null>(null);

const form = reactive({
  code: '',
  name: '',
  type: 'api' as PermissionView['type'],
  parentId: null as number | null,
  sort: 10,
  enabled: true,
});

const isSuperAdmin = computed(() => currentUser.value?.role === 'SUPER_ADMIN');
const canManage = computed(
  () => isSuperAdmin.value
    || (currentUser.value?.platformPermissions?.[props.platform] ?? [])
      .includes('access:role:manage'),
);

const filtered = computed(() => {
  const needle = keyword.value.trim().toLowerCase();
  if (!needle) return permissions.value;
  return permissions.value.filter((permission) =>
    [permission.name, permission.code, permission.type]
      .some((value) => value.toLowerCase().includes(needle)),
  );
});

const parentOptions = computed(() =>
  permissions.value.filter((permission) => permission.id !== editing.value?.id),
);

async function load(): Promise<void> {
  loading.value = true;
  notice.value = '';
  try {
    permissions.value = await rbacApi.listPermissions(props.platform);
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    loading.value = false;
  }
}

function openCreate(): void {
  editing.value = null;
  Object.assign(form, {
    code: '',
    name: '',
    type: 'api',
    parentId: null,
    sort: 10,
    enabled: true,
  });
  modalOpen.value = true;
}

function openEdit(permission: PermissionView): void {
  editing.value = permission;
  Object.assign(form, {
    code: permission.code,
    name: permission.name,
    type: permission.type,
    parentId: permission.parentId,
    sort: permission.sort,
    enabled: permission.status === 1,
  });
  modalOpen.value = true;
}

async function save(): Promise<void> {
  if (!form.name.trim() || !form.code.trim()) {
    notice.value = '权限名称和权限标识不能为空';
    return;
  }
  saving.value = true;
  notice.value = '';
  try {
    const payload = {
      platform: props.platform,
      code: form.code.trim(),
      name: form.name.trim(),
      type: form.type,
      parentId: form.parentId,
      sort: form.sort,
      enabled: form.enabled,
    };
    if (editing.value) {
      await rbacApi.updatePermission(editing.value.id, payload);
    } else {
      await rbacApi.createPermission(payload);
    }
    modalOpen.value = false;
    await load();
    notice.value = editing.value ? '权限已更新' : '权限已创建';
  } catch (error) {
    notice.value = messageOf(error);
  } finally {
    saving.value = false;
  }
}

async function remove(permission: PermissionView): Promise<void> {
  if (!window.confirm(`确认删除权限 ${permission.name}？仍被角色引用的权限不能删除。`)) {
    return;
  }
  try {
    await rbacApi.deletePermission(permission.id);
    await load();
    notice.value = '权限已删除';
  } catch (error) {
    notice.value = messageOf(error);
  }
}

function parentName(parentId: number | null): string {
  if (!parentId) return '—';
  return permissions.value.find((item) => item.id === parentId)?.name ?? `#${parentId}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function permissionTypeLabel(type: PermissionView['type']): string {
  return type === 'menu' ? '菜单' : type === 'button' ? '按钮' : 'API';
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
      <h1>权限目录</h1>
    </div>
    <div class="rbac-actions">
      <label class="search-box">
        <span>搜索权限</span>
        <input v-model="keyword" type="search" placeholder="权限名称、编码或类型" />
      </label>
      <button v-if="canManage" class="btn btn--primary" type="button" @click="openCreate">
        新建权限
      </button>
    </div>
  </section>

  <p v-if="notice" class="notice" role="status">{{ notice }}</p>

  <section class="rbac-card">
    <div class="rbac-card__hd">
      <span>{{ platform }} 平台权限目录</span>
      <em>{{ filtered.length }} / {{ permissions.length }}</em>
    </div>
    <div v-if="loading" class="loading">正在加载权限…</div>
    <div v-else class="table-wrap">
      <table class="rbac-table">
        <thead>
          <tr>
            <th>权限</th>
            <th>类型</th>
            <th>父权限</th>
            <th>排序</th>
            <th>来源</th>
            <th>状态</th>
            <th v-if="canManage" class="right">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="permission in filtered" :key="permission.id">
            <td>
              <div class="permission-cell">
                <b>{{ permission.name }}</b>
              </div>
            </td>
            <td><span class="tag-chip">{{ permissionTypeLabel(permission.type) }}</span></td>
            <td>{{ parentName(permission.parentId) }}</td>
            <td class="mono">{{ permission.sort }}</td>
            <td>{{ permission.builtIn ? '内置' : '自定义' }}</td>
            <td>
              <span class="state" :class="permission.status === 1 ? 'state--ok' : 'state--off'">
                {{ permission.status === 1 ? '启用' : '禁用' }}
              </span>
            </td>
            <td v-if="canManage" class="right action-cell">
              <button class="btn btn--text" type="button" @click="openEdit(permission)">编辑</button>
              <button
                v-if="!permission.builtIn"
                class="btn btn--text danger-text"
                type="button"
                @click="remove(permission)"
              >
                删除
              </button>
            </td>
          </tr>
          <tr v-if="!filtered.length">
            <td :colspan="canManage ? 7 : 6" class="empty-cell">当前平台还没有权限定义</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <AppModal
    :open="modalOpen"
    :title="editing ? '编辑权限' : '新建权限'"
    @close="modalOpen = false"
  >
    <form class="form-stack" @submit.prevent="save">
      <div class="form-cols" :class="{ 'form-cols--single': Boolean(editing) }">
        <label class="field">
          <span class="field__label">权限名称 *</span>
          <input v-model="form.name" class="input" placeholder="例如：查看审批工单" />
        </label>
        <label v-if="!editing" class="field">
          <span class="field__label">权限标识 *</span>
          <input
            v-model="form.code"
            class="input"
            :disabled="Boolean(editing)"
            placeholder="例如：approval:read"
          />
        </label>
      </div>
      <div class="form-cols">
        <label class="field">
          <span class="field__label">权限类型</span>
          <select v-model="form.type" class="input">
            <option value="api">API</option>
            <option value="menu">菜单</option>
            <option value="button">按钮</option>
          </select>
        </label>
        <label class="field">
          <span class="field__label">排序</span>
          <input v-model.number="form.sort" class="input" type="number" min="0" max="9999" />
        </label>
      </div>
      <label class="field">
        <span class="field__label">父权限</span>
        <select v-model="form.parentId" class="input">
          <option :value="null">无</option>
          <option v-for="permission in parentOptions" :key="permission.id" :value="permission.id">
            {{ permission.name }}
          </option>
        </select>
      </label>
      <label class="field">
        <span class="field__label">状态</span>
        <select v-model="form.enabled" class="input" :disabled="editing?.builtIn">
          <option :value="true">启用</option>
          <option :value="false">禁用</option>
        </select>
      </label>
      <p class="hint">内置权限不能修改或删除。</p>
    </form>
    <template #footer>
      <button class="btn btn--ghost" type="button" @click="modalOpen = false">取消</button>
      <button class="btn btn--primary" type="button" :disabled="saving" @click="save">
        {{ saving ? '保存中…' : '保存权限' }}
      </button>
    </template>
  </AppModal>
</template>
