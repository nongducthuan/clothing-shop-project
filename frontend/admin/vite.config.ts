import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  // Admin được phục vụ dưới /admin của storefront (cùng origin → dùng chung phiên đăng nhập).
  base: '/admin/',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
    // Khi truy cập qua proxy của storefront (:5173/admin), HMR websocket phải nối thẳng tới Vite.
    hmr: { port: 5174, clientPort: 5174 },
  },
  build: {
    // Xuất ra dist/admin để URL tĩnh khớp với base '/admin/' khi deploy.
    outDir: 'dist/admin',
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@shop/shared': path.resolve(import.meta.dirname, '../shared/src'),
    },
  },
});
