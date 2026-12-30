import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { worldServer } from './tools/worldServer.ts';

/** A fingerprint of the code that builds maps, so maps saved by older code are not used. */
function mapVersion(): string {
  const hash = createHash('sha256');
  for (const folder of ['src/import', 'src/mapbuild', 'src/shared']) {
    const path = join(import.meta.dirname, folder);
    for (const file of readdirSync(path).sort()) hash.update(file).update(readFileSync(join(path, file)));
  }
  return hash.digest('hex').slice(0, 12);
}

export default defineConfig(({ mode }) => ({
  // The web version is served from a folder, and carries web/ with its ready-made world.
  ...(mode === 'web' ? { base: './', publicDir: 'web' } : {}),
  plugins: [react(), worldServer(import.meta.dirname)],
  define: { __MAP_VERSION__: JSON.stringify(mapVersion()), __HOSTED__: JSON.stringify(mode === 'web') },
  server: { port: 5180, strictPort: true, host: 'localhost' },
  preview: { port: 5181, strictPort: true, host: 'localhost' },
  worker: { format: 'es' },
  build: { target: 'es2024', chunkSizeWarningLimit: 2000 },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
}));
