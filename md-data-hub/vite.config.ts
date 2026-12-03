import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { ALIAS } from './vite.paths';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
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
    port: 5275,
    proxy: {
      /*
       * DataHub 后端 = data-platform 服务，本地默认端口 9092
       * （定位类配置在 data-platform 的 bootstrap.yml，SERVER_PORT 可覆盖）。
       *
       * mock 模式下这个代理不会被命中 —— api/* 里的每个函数都在 USE_MOCK
       * 分支直接返回，前端根本不发请求。所以端口写错时症状很隐蔽：
       * 只有把 VITE_USE_MOCK 置为 false 之后才会暴露出来。
       */
      '/api': {
        target: 'http://localhost:9092',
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
