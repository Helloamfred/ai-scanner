import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  envDir: '..', // read VITE_* values from the repo-root .env
  server: {
    port: 5173,
    // In development the API runs on :4000. Proxying keeps everything same-origin,
    // so cookies and OAuth redirects work exactly like production.
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: false },
    },
  },
});
