import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    strictPort: true,
    // The workspace root also contains server credentials and connection state.
    fs: { allow: ['.', '../../node_modules'] },
    proxy: { '/api': 'http://localhost:3000' },
  },
});
