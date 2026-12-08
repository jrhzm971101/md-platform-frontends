import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { ALIAS } from './vite.paths';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const GATEWAY = env.VITE_DEV_GATEWAY || 'http://localhost:8080';
  return {
  plugins: [vue()],
  /*
   * 部署基路径。门户是入口页，永远在根路径，默认 '/'。
   * 仍然做成可配：本地起多个站点模拟"一包多站"时，会临时把它挂到别的前缀下验证。
   *
   * 它只影响资源 URL；路由 base 在 src/app/router.ts，取的是 import.meta.env.BASE_URL。
   */
  base: env.VITE_PUBLIC_PATH || '/',
  resolve: {
    alias: ALIAS,
  },
  server: {
    host: '0.0.0.0',
    // 门户是入口页，端口排在业务平台之前（md-data-hub 用 5275）。
    port: 5274,
    proxy: {
      /*
       * API 请求统一先到 Gateway。登录、换票、IAM 管理与三个平台的业务接口
       * 分别由网关的路由前缀转发；页面段 /agent、/data、/personnel 仍代理到
       * 各自的 Vite 开发服务器。
       */
      '/api': {
        target: GATEWAY,
        changeOrigin: true,
      },
      '/user': {
        target: GATEWAY,
        changeOrigin: true,
      },
      '/iam': {
        target: GATEWAY,
        changeOrigin: true,
      },
      '/auth': {
        target: GATEWAY,
        changeOrigin: true,
      },
      '/agent': {
        target: 'http://localhost:5273',
        changeOrigin: true,
      },
      '/agent-platform': {
        target: GATEWAY,
        changeOrigin: true,
      },
      '/data-platform': {
        target: GATEWAY,
        changeOrigin: true,
      },
      '/personnel-platform': {
        target: GATEWAY,
        changeOrigin: true,
      },
      '/data': {
        target: 'http://localhost:5275',
        changeOrigin: true,
      },
      '/personnel': {
        target: 'http://localhost:5276',
        changeOrigin: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vue: ['vue', 'vue-router'],
        },
      },
    },
  },
  };
});
