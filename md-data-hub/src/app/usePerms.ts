/*
 * 权限上下文：把「当前账号 + 角色表」合成一个可以到处用的 can()。
 *
 * 两个查询分别缓存（accounts / roles），切换账号时不需要重新请求，
 * 只重算 computed —— 顶栏切账号是高频操作，不该每次都打接口。
 */
import { computed, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { fetchAccounts } from '@/api/accounts';
import { fetchRbac } from '@/api/roles';
import { queryKeys } from '@/lib/queryKeys';
import {
  AUTH_DISABLED,
  accountIsSuperuser,
  computePermissions,
  currentLogin,
  setCurrentLogin,
} from '@/lib/session';

export function usePerms() {
  const accountsQuery = useQuery({ queryKey: queryKeys.accounts, queryFn: fetchAccounts });
  const rbacQuery = useQuery({ queryKey: queryKeys.roles, queryFn: fetchRbac });

  /*
   * 权限源不可用（401 / 404 / 网络）时 perms 会是空数组，而 AppShell 的 visibleGroups
   * 是按 can() 过滤的 —— 结果是**左侧导航整条消失**，页面上却一点报错都没有。
   * 这种「静默地少一块」必须留一条日志，否则下次还是靠猜。
   *
   * 注意区分：账号真的没绑角色（perms 合法地为空）不会走到这里，那是另一回事。
   */
  watch(
    () => [accountsQuery.isError.value, rbacQuery.isError.value] as const,
    ([accountsFailed, rbacFailed]) => {
      if (!accountsFailed && !rbacFailed) return;
      console.warn(
        '[data-hub] 权限源加载失败：/api/accounts 或 /api/roles 不可用，权限集为空 →'
          + ' 左侧导航会全部隐藏。局部联调时把 .env.local 的 VITE_USE_MOCK_RBAC 置为 true。',
        accountsQuery.error.value ?? rbacQuery.error.value,
      );
    },
    { immediate: true },
  );

  const accounts = computed(() => accountsQuery.data.value ?? []);
  const roles = computed(() => rbacQuery.data.value?.roles ?? []);
  const currentAccount = computed(() =>
    accounts.value.find((item) => item.login === currentLogin.value),
  );
  const perms = computed(() => computePermissions(currentAccount.value, roles.value));

  const can = (key: string | undefined) => {
    if (!key) return true;
    // 联调期关闭鉴权：导航与按钮不再按权限过滤。
    // 顺带绕开"账号/角色接口没接上 → 权限集为空 → 左侧导航整条消失"这个坑。
    if (AUTH_DISABLED) return true;
    if (accountIsSuperuser(perms.value)) return true;
    return perms.value.includes(key);
  };

  return { accounts, roles, currentAccount, perms, can, setCurrentLogin };
}
