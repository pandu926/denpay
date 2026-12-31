import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      // Serve Vite's public env URL instead of exposing pnpm's hidden directory to the browser.
      name: 'denpay-dev-client',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url !== '/@vite/client') return next();
          try {
            const client = await server.transformRequest('/@vite/client');
            if (!client) return next();
            res.setHeader('Content-Type', 'text/javascript');
            res.setHeader('Cache-Control', 'no-cache');
            res.end(
              client.code.replace(
                /"\/node_modules\/\.pnpm\/vite@[^"]+\/vite\/dist\/client\/env\.mjs"/,
                '"/@vite/env"',
              ),
            );
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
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
