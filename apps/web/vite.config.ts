/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react(), {
    // Sharing previews need an absolute image address, which only the deployment knows.
    name: 'og-image',
    transformIndexHtml: () => {
      const origin = process.env.WEB_PUBLIC_URL?.replace(/\/+$/, '');
      return origin?.startsWith('https://') ? [{ tag: 'meta', attrs: { property: 'og:image', content: `${origin}/og.png` }, injectTo: 'head' }] : [];
    },
  }],
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:4000' } },
  test: { environment: 'jsdom', globals: true, setupFiles: ['./src/test/setup.ts'], css: false },
});
