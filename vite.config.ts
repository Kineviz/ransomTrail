import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = Number(process.env.PORT ?? 8800);

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.WEB_PORT ?? 5180),
    strictPort: true,
    // The API only accepts loopback Host headers, so rewrite Host to the API's own. The canvas page
    // and its WebSocket go through here too, so the app and the framed canvas share one origin:
    // the app drives the engine inside the frame, which a cross-origin frame would not allow.
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true },
      '/canvas': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true, ws: true },
    },
  },
});
