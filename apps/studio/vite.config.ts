import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const fromRepoRoot = (relativePath: string): string =>
  fileURLToPath(new URL(relativePath, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^@tinyverse\/schema$/, replacement: fromRepoRoot('../../packages/schema/src/index.ts') },
      { find: /^@tinyverse\/engine\/cutout$/, replacement: fromRepoRoot('../../packages/engine/src/cutout/index.ts') },
      { find: /^@tinyverse\/engine\/export$/, replacement: fromRepoRoot('../../packages/engine/src/export/index.ts') },
      { find: /^@tinyverse\/engine\/styles\/toon$/, replacement: fromRepoRoot('../../packages/engine/src/styles/toon/index.ts') },
      { find: /^@tinyverse\/engine\/styles\/studio$/, replacement: fromRepoRoot('../../packages/engine/src/styles/studio/index.ts') },
      { find: /^@tinyverse\/engine\/addons\/street$/, replacement: fromRepoRoot('../../packages/engine/src/addons/street/index.ts') },
      { find: /^@tinyverse\/engine\/addons\/editor$/, replacement: fromRepoRoot('../../packages/engine/src/addons/editor/index.ts') },
      { find: /^@tinyverse\/engine$/, replacement: fromRepoRoot('../../packages/engine/src/index.ts') },
      { find: /^@tinyverse\/elements\/react$/, replacement: fromRepoRoot('../../packages/elements/src/react.tsx') },
      { find: /^@tinyverse\/elements$/, replacement: fromRepoRoot('../../packages/elements/src/index.ts') },
      { find: /^@tinyverse\/kit-drink$/, replacement: fromRepoRoot('../../kits/drink-kit/src/index.ts') },
      { find: /^@tinyverse\/kit-box$/, replacement: fromRepoRoot('../../kits/box-kit/src/index.ts') },
      { find: /^@tinyverse\/kit-cake$/, replacement: fromRepoRoot('../../kits/cake-kit/src/index.ts') },
    ],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      output: {
        // Isolate Three.js from Studio UI while leaving `mediabunny` unpinned so
        // dynamic import('mediabunny') emits a lazy async chunk loaded only on MP4 export.
        manualChunks(id) {
          const normalized = id.split('\\').join('/');
          if (normalized.includes('/node_modules/three/')) {
            return 'vendor-three';
          }
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
});
