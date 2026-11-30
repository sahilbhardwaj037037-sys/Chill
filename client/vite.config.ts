import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const allowedTunnelHosts = (process.env.VITE_ALLOWED_HOST ?? '')
  .split(',')
  .map((host) =>
    host
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, ''),
  )
  .filter((host) => host.length > 0 && host !== '*');

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    ...(allowedTunnelHosts.length > 0
      ? { allowedHosts: allowedTunnelHosts }
      : {}),
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:3001',
        ws: true,
      },
    },
  },
});
