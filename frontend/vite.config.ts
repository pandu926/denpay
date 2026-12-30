import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8095',
      '/webhooks': 'http://127.0.0.1:8095',
      '/healthz': 'http://127.0.0.1:8095',
      '/readyz': 'http://127.0.0.1:8095',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
