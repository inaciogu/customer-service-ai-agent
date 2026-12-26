import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// In production Express serves widget.html at /widget/:key; mirror that path in dev.
const widgetRoute: Plugin = {
  name: 'widget-route',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (/^\/widget\/web_[a-f0-9]+\/?(\?|$)/.test(req.url ?? '')) req.url = '/widget.html';
      next();
    });
  },
};

export default defineConfig({
  plugins: [react(), widgetRoute],
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        widget: fileURLToPath(new URL('./widget.html', import.meta.url)),
      },
    },
  },
  server: {
    strictPort: true,
    // The workspace root also contains server credentials and connection state.
    fs: { allow: ['.', '../../node_modules'] },
    proxy: { '/api': 'http://localhost:3000' },
  },
});
