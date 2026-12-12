import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';

const r = (p) => fileURLToPath(new URL(p, import.meta.url));
const backend = `http://127.0.0.1:${process.env.PORT || 3000}`;

// 三个页面：入口页、再来一条（/director/）、百变片场（/style-lab/）
export default defineConfig({
  root: r('./web'),
  publicDir: false,
  plugins: [vue()],
  resolve: {
    alias: {
      '@shared': r('./web/shared'),
      '@server': r('./server'),
    },
  },
  build: {
    outDir: r('./dist'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        portal: r('./web/index.html'),
        director: r('./web/director/index.html'),
        styleLab: r('./web/style-lab/index.html'),
      },
    },
  },
  server: {
    port: 5173,
    fs: { allow: [r('.')] },
    proxy: {
      '/api': { target: backend, changeOrigin: false },
      '/media': { target: backend, changeOrigin: false },
    },
  },
});
