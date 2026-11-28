import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    // three is only needed by the twin views; never preload it from index.html.
    modulePreload: {
      resolveDependencies: (_url, deps) => deps.filter((dep) => !/\/three-[^/]*\.js$/.test(dep)),
    },
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (
            /node_modules\/(three|@react-three|three-stdlib|meshline|troika-[^/]+|@use-gesture|zustand|suspend-react|its-fine|react-use-measure)\//.test(
              id,
            )
          )
            return 'three';
          if (
            /node_modules\/(recharts|recharts-scale|d3-[^/]+|victory-vendor|decimal\.js-light|internmap)\//.test(
              id,
            )
          )
            return 'charts';
          if (/node_modules\/(motion|framer-motion|motion-dom|motion-utils)\//.test(id))
            return 'motion';
          if (/node_modules\/@supabase\//.test(id)) return 'supabase';
          if (/node_modules\/(@radix-ui|cmdk|sonner)\//.test(id)) return 'ui-vendor';
          return undefined;
        },
      },
    },
  },
  // Docker mounts node_modules as a read-only dependency volume. Keep Vite's
  // optimizer cache in the writable source mount instead.
  cacheDir: process.env.VITE_CACHE_DIR ?? '.vite-cache',
  server: {
    host: '0.0.0.0',
    port: 5173,
    // Required for reliable hot reload when sources are bind-mounted on
    // Windows / Docker Desktop. Set VITE_POLLING=false to disable locally.
    watch: { usePolling: process.env.VITE_POLLING !== 'false', interval: 500 },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
