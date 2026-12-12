<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import BrandMark from '@/components/BrandMark.vue';
import { fetchMe } from '@/api/auth';
import { ApiError } from '@/api/http';
import type { PlatformCode } from '@/api/types';
import { currentUser, setUser } from '@/lib/session';
import UserManagement from '@/components/rbac/UserManagement.vue';
import RoleManagement from '@/components/rbac/RoleManagement.vue';
import PermissionManagement from '@/components/rbac/PermissionManagement.vue';
import { PLATFORM_CODES } from '@/lib/platformLabels';

const route = useRoute();
const router = useRouter();
const portalUrl = import.meta.env.VITE_PORTAL_URL ?? '/';

const section = computed(() => {
  const value = String(route.params.section ?? '');
  return ['users', 'roles', 'permissions'].includes(value) ? value : 'users';
});
const refreshing = ref(true);
const notice = ref('');

const user = currentUser;
const isSuperAdmin = computed(() => user.value?.role === 'SUPER_ADMIN');
const globalRoleLabel = computed(() => {
  const labels: Record<string, string> = {
    SUPER_ADMIN: '超级管理员',
    ADMIN: '管理员',
    VIEWER: '普通用户',
  };
  return labels[user.value?.role ?? ''] ?? '普通用户';
});

function canOn(platform: PlatformCode, permission: string): boolean {
  if (isSuperAdmin.value) return true;
  return (user.value?.platformPermissions?.[platform] ?? []).includes(permission);
}

function canAny(...permissions: string[]): boolean {
  if (isSuperAdmin.value) return true;
  return PLATFORM_CODES.some((platform) =>
    permissions.some((permission) => canOn(platform, permission)),
  );
}

const canReadUsers = computed(
  () => isSuperAdmin.value
    || (user.value?.platformPermissions?.personnel ?? []).includes('user:read'),
);
const canReadRoles = computed(
  () => canAny('access:role:manage', 'access:member:read'),
);
const canManageRoles = computed(() => canAny('access:role:manage'));

const sectionAllowed = computed(() => {
  if (section.value === 'users') return canReadUsers.value;
  if (section.value === 'roles') return canReadRoles.value;
  return canManageRoles.value;
});

function go(next: string): void {
  void router.push(`/${next}`);
}

function backToPortal(): void {
  window.location.assign(portalUrl);
}

async function refreshClaims(): Promise<void> {
  refreshing.value = true;
  notice.value = '';
  try {
    if (!user.value?.username) return;
    setUser(await fetchMe());
  } catch (error) {
    notice.value = error instanceof ApiError
      ? `刷新权限信息失败：${error.message}`
      : '刷新权限信息失败，请刷新页面重试';
  } finally {
    refreshing.value = false;
  }
}

onMounted(refreshClaims);
</script>

<template>
  <div class="admin-page">
    <header class="admin-top">
      <a class="admin-brand" :href="portalUrl" aria-label="返回平台入口">
        <BrandMark :size="30" />
        <span>
          <b>Mindigital</b>
          <em>人事与权限中心</em>
        </span>
      </a>
      <span class="admin-top__sep" aria-hidden="true"></span>
      <span class="admin-top__title">权限管理</span>
      <span class="spacer"></span>
      <button
        class="portal-button"
        type="button"
        title="返回统一门户"
        aria-label="返回统一门户"
        @click="backToPortal"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M3 10.8 12 3l9 7.8" />
          <path d="M5.5 9.5V21h13V9.5" />
          <path d="M9.5 21v-6h5v6" />
        </svg>
        <span>门户</span>
      </button>
    </header>

    <div class="admin-layout">
      <aside class="admin-side" aria-label="权限管理导航">
        <div class="admin-who">
          <span class="admin-who__av">
            {{ (user?.displayName || user?.username || '?').slice(0, 1).toUpperCase() }}
          </span>
          <span>
            <b>{{ user?.displayName || user?.username }}</b>
            <em>{{ globalRoleLabel }}</em>
          </span>
        </div>

        <nav class="admin-nav">
          <button
            v-if="canReadUsers"
            type="button"
            :class="{ active: section === 'users' }"
            :aria-current="section === 'users' ? 'page' : undefined"
            @click="go('users')"
          >
            <span class="admin-nav__ico" aria-hidden="true">
              <svg viewBox="0 0 20 20" fill="none">
                <circle cx="7.2" cy="6.4" r="2.7" stroke="currentColor" stroke-width="1.5" />
                <path d="M2.8 15.8c.3-2.6 1.9-4.2 4.4-4.2s4.1 1.6 4.4 4.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                <path d="M12.2 5.5a2.3 2.3 0 0 1 0 4.4M13.3 12c2 .4 3.2 1.8 3.5 3.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              </svg>
            </span>
            <span><b>用户与角色</b><em>全局账号与各平台角色绑定</em></span>
          </button>
          <button
            v-if="canReadRoles"
            type="button"
            :class="{ active: section === 'roles' }"
            :aria-current="section === 'roles' ? 'page' : undefined"
            @click="go('roles')"
          >
            <span class="admin-nav__ico" aria-hidden="true">
              <svg viewBox="0 0 20 20" fill="none">
                <path d="M10 2.5 16 5v4.5c0 3.4-2.2 6-6 7.9-3.8-1.9-6-4.5-6-7.9V5l6-2.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
                <path d="m7.5 9.8 1.6 1.6 3.4-3.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </span>
            <span><b>角色管理</b><em>角色定义与权限组合</em></span>
          </button>
          <button
            v-if="canManageRoles"
            type="button"
            :class="{ active: section === 'permissions' }"
            :aria-current="section === 'permissions' ? 'page' : undefined"
            @click="go('permissions')"
          >
            <span class="admin-nav__ico" aria-hidden="true">
              <svg viewBox="0 0 20 20" fill="none">
                <rect x="3" y="4" width="14" height="12" rx="2.5" stroke="currentColor" stroke-width="1.5" />
                <path d="M3 8h14M8 8v8" stroke="currentColor" stroke-width="1.5" />
              </svg>
            </span>
            <span><b>权限目录</b><em>菜单、操作与数据权限</em></span>
          </button>
        </nav>

      </aside>

      <main class="admin-main">
        <div v-if="notice" class="notice" role="alert">{{ notice }}</div>
        <div v-if="refreshing" class="loading">正在刷新权限信息…</div>
        <div v-else-if="!sectionAllowed" class="admin-denied">
          <h1>当前账号无权访问此页</h1>
          <p>请联系管理员补充对应平台的访问或管理权限。</p>
          <button class="btn btn--primary" type="button" @click="backToPortal">
            返回门户
          </button>
        </div>
        <template v-else>
          <UserManagement v-if="section === 'users'" />
          <RoleManagement v-else-if="section === 'roles'" />
          <PermissionManagement v-else />
        </template>
      </main>
    </div>
  </div>
</template>
