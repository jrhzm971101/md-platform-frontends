import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { ALIAS } from './vite.paths';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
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
    // 门户是入口页，端口排在业务平台之前（md-data-hub 用 5275）。
    port: 5274,
    proxy: {
      /*
       * 门户只跟两个后端说话：md-iam（账号/登录/平台清单）。
       * 未来网关成为唯一入口时，这里换成 http://localhost:8080 即可 ——
       * 路径不用改，因为网关的路由前缀与 iam 自身的路径一致（/api/auth/**、/api/platforms）。
       *
       * 注意 9090 是 md-iam 的默认端口（见 md-iam/src/main/resources/bootstrap.yml）。
       * mock 模式下这个代理不会被命中 —— api/* 都在 USE_MOCK 分支直接返回。
       */
      '/api': {
        target: 'http://localhost:9090',
        changeOrigin: true,
      },
      /*
       * Personnel 从统一门户加载，浏览器 origin 是 5274。它使用的 RBAC 接口
       * 不只挂在 /api 下，还沿用 IAM 历史的 /user/** 与 /iam/** 前缀。
       * 这里漏代理时，Vite 会把这些请求回退成门户 index.html（HTTP 200 +
       * text/html），页面最终只报「响应不是合法 JSON」——必须与 5276 的
       * Personnel 独立开发代理保持同一组后端前缀。
       */
      '/user': {
        target: 'http://localhost:9090',
        changeOrigin: true,
      },
      '/iam': {
        target: 'http://localhost:9090',
        changeOrigin: true,
      },
      '/agent': {
        target: 'http://localhost:5273',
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
