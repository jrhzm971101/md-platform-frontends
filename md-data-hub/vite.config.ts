import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { ALIAS } from './vite.paths';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const GATEWAY = env.VITE_DEV_GATEWAY || 'http://localhost:8080';
  return {
  plugins: [vue()],
  /*
   * 部署基路径。默认 '/'（本地 dev 与独立部署都是根路径）；
   * 打包进"一包多站"时由 .env.deploy 给成 '/data/' —— 页面部署在 /data/ 下。
   *
   * 注意它只影响**资源 URL**（/data/assets/xxx.js）。路由的 base 是另一处，
   * 见 src/app/router.ts 的 createWebHistory(import.meta.env.BASE_URL)：
   * 那个 BASE_URL 就是这里算出来的 base，写一处就够，但两处必须都在。
   */
  base: env.VITE_PUBLIC_PATH || '/data/',
  resolve: {
    alias: ALIAS,
  },
  server: {
    host: '0.0.0.0',
    port: 5275,
    proxy: {
      /*
       * 全平台智能客服统一调用 Agent 服务的 Agentic RAG 接口。
       * 页面仍由本 Vite 服务提供，但 /agent-platform/** 先交给 Gateway。
       */
      '/agent-platform': {
        target: GATEWAY,
        changeOrigin: true,
      },
      /*
       * 业务接口先到 Gateway，再由 /data-platform/** 路由到数据服务。
       * 换票与 IAM 管理使用各自的路径前缀，不能错误拼成
       * /data-platform/api/auth/refresh。
       */
      '/data-platform': {
        target: GATEWAY,
        changeOrigin: true,
      },
      '/api': {
        target: GATEWAY,
        changeOrigin: true,
      },
      '/iam': {
        target: GATEWAY,
        changeOrigin: true,
      },
    },
  },
  build: {
    // Element Plus 全量引入，vendor chunk 天生接近 1MB，阈值提到它之上。
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        /*
         * 按「变更频率」拆 chunk：框架 → 组件库 → 数据层 → 业务代码。
         * 业务代码单独一份，改页面时不会让整包缓存失效。
         */
        manualChunks: {
          vue: ['vue', 'vue-router', 'pinia'],
          'element-plus': ['element-plus', '@element-plus/icons-vue'],
          query: ['@tanstack/vue-query'],
        },
      },
    },
  },
  };
});
