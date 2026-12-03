import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    base: env.VITE_PUBLIC_PATH || '/personnel/',
    plugins: [vue()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      port: 5276,
      proxy: {
        '/api': { target: 'http://localhost:9090', changeOrigin: true },
        '/user': { target: 'http://localhost:9090', changeOrigin: true },
        '/iam': { target: 'http://localhost:9090', changeOrigin: true },
      },
    },
  };
});
