import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import { ALIAS } from './vite.paths';

/*
 * 单测配置独立一份，**不再 merge vite.config.ts**：
 * 那边现在是 (mode) => config 的形式（按 mode 读 VITE_PUBLIC_PATH 当 base），
 * 而 mergeConfig 只吃对象，传回调会直接报 "Cannot merge config in form of callback"。
 *
 * 单测用不到 base / proxy / manualChunks，所以这里只保留它真正需要的两项：
 * vue 插件和 @ 别名（别名来自 vite.paths.ts，与打包配置共用一份，不会走偏）。
 */
export default defineConfig({
  plugins: [vue()],
  resolve: { alias: ALIAS },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
  },
});
