import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const GATEWAY = env.VITE_DEV_GATEWAY || 'http://localhost:8080';
  return {
    base: env.VITE_PUBLIC_PATH || '/personnel/',
    plugins: [vue()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 5276,
      proxy: {
        '/agent-platform': { target: GATEWAY, changeOrigin: true },
        '/api': { target: GATEWAY, changeOrigin: true },
        '/user': { target: GATEWAY, changeOrigin: true },
        '/iam': { target: GATEWAY, changeOrigin: true },
        '/personnel-platform': { target: GATEWAY, changeOrigin: true },
      },
    },
  };
});
