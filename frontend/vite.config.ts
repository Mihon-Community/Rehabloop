import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Preload the latin Inter woff2 so the body font starts downloading with the
// HTML instead of after the CSS is parsed. Build-only; if the hashed asset is
// not found (e.g. the font package changes) nothing is injected. Plus Jakarta
// is intentionally not preloaded. font-display: swap stays in @fontsource.
function preloadInterLatin(): Plugin {
  let base = '/';
  return {
    name: 'rehabloop:preload-inter-latin',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const font = Object.keys(ctx.bundle ?? {}).find((file) =>
          /(^|\/)inter-latin-wght-normal-[^/]+\.woff2$/.test(file),
        );
        if (!font) return undefined;
        return [
          {
            tag: 'link',
            attrs: {
              rel: 'preload',
              href: `${base}${font}`,
              as: 'font',
              type: 'font/woff2',
              crossorigin: '',
            },
            injectTo: 'head',
          },
        ];
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadInterLatin()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    // Guard only: never modulepreload the three chunk from index.html. The real
    // guarantee that three (and charts) stay off the first load is the
    // react-vendor and Vite-helper pinning in manualChunks below; without it,
    // shared runtime modules land in three/charts and the entry imports them
    // statically regardless of this filter.
    modulePreload: {
      resolveDependencies: (_url, deps) => deps.filter((dep) => !/\/three-[^/]*\.js$/.test(dep)),
    },
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          // Vite/Rollup runtime helpers are shared by every chunk. Pin them to
          // react-vendor so they never get folded into a lazy chunk (three),
          // which would make the entry import that chunk statically.
          if (
            id.includes('vite/preload-helper') ||
            id.includes('commonjsHelpers') ||
            id.includes('modulepreload-polyfill')
          )
            return 'react-vendor';
          if (!id.includes('node_modules')) return undefined;
          // Exact node_modules/<name>/ boundaries: react-router, react-redux and
          // react-reconciler must not match here. tslib is shared by @supabase
          // and eager UI deps; left unpinned it lands in the supabase chunk and
          // the entry imports that chunk statically.
          if (
            /node_modules\/(react|react-dom|scheduler|use-sync-external-store|@babel\/runtime|clsx|tailwind-merge|react-is|tslib)\//.test(
              id,
            )
          )
            return 'react-vendor';
          if (
            /node_modules\/(three|@react-three|three-stdlib|meshline|troika-[^/]+|@use-gesture|zustand|suspend-react|its-fine|react-use-measure|react-reconciler)\//.test(
              id,
            )
          )
            return 'three';
          if (
            /node_modules\/(recharts|recharts-scale|d3-[^/]+|victory-vendor|decimal\.js-light|internmap|es-toolkit|@reduxjs|redux|react-redux|immer|reselect|eventemitter3)\//.test(
              id,
            )
          )
            return 'charts';
          if (/node_modules\/(motion|framer-motion|motion-dom|motion-utils)\//.test(id))
            return 'motion';
          if (/node_modules\/@supabase\//.test(id)) return 'supabase';
          // sonner (Toaster, mounted on every page) gets its own chunk; radix and
          // cmdk stay unassigned so Rollup co-locates them with their lazy users.
          if (/node_modules\/sonner\//.test(id)) return 'sonner';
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
    // Screens are lazy-loaded, so a test that mounts the app shell first waits
    // for those modules to transform; 5 s was too tight under a full parallel run.
    testTimeout: 20000,
  },
});
