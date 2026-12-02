import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'backend/server.ts',
    outDir: 'dist-backend',
    target: 'node22',
    minify: false,
  },
});
