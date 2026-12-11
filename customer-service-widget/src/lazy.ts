import { defineAsyncComponent } from 'vue';

/**
 * 客服面板包含 markdown-it 和完整交互状态，按需加载，避免拖慢四端首屏。
 */
export const CustomerServiceWidget = defineAsyncComponent({
  loader: () => import('./CustomerServiceWidget.vue'),
  delay: 180,
  timeout: 15_000,
  suspensible: false,
});
