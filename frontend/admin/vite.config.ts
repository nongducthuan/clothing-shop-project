import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  // Admin chạy ở gốc domain riêng (loom-admin-vn.vercel.app), không còn nằm dưới /admin của storefront.
  base: '/',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@shop/shared': path.resolve(import.meta.dirname, '../shared/src'),
    },
  },
});
