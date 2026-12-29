import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { worldServer } from './tools/worldServer.ts';

export default defineConfig({
  plugins: [react(), worldServer(import.meta.dirname)],
  server: { port: 5180, strictPort: true, host: 'localhost' },
  preview: { port: 5181, strictPort: true, host: 'localhost' },
  worker: { format: 'es' },
  build: { target: 'es2024', chunkSizeWarningLimit: 2000 },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
