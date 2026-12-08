import { onActivated, onDeactivated, ref } from 'vue';

/**
 * 页面是否处于当前激活的标签。
 *
 * AppShell 用 keep-alive 保留已打开页面，所以组件切走后仍会继续 mounted：
 * TanStack Query 的 refetchInterval 不会因为路由切换自动停止，SSE 也不会。
 * 轮询型页面统一用这个状态关闭后台取数，避免多个历史标签在后台叠加请求。
 */
export function usePageActive() {
  const active = ref(true);

  onActivated(() => {
    active.value = true;
  });
  onDeactivated(() => {
    active.value = false;
  });

  return active;
}
