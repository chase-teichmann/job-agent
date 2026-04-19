import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        // Suppress ECONNREFUSED noise while the backend is starting up.
        // The error is expected for the first ~15s of `npm run dev` —
        // the backend compiles TypeScript before it can serve requests.
        configure: (proxy) => {
          proxy.on('error', (err, _req, res) => {
            if (err.message.includes('ECONNREFUSED')) {
              // Return a clean 503 instead of letting Vite log the full stack
              if ('writeHead' in res && typeof (res as any).writeHead === 'function') {
                (res as any).writeHead(503, { 'Content-Type': 'application/json' });
                (res as any).end(JSON.stringify({ error: 'Backend starting…' }));
              }
            }
          });
        },
      },
    },
  },
});
