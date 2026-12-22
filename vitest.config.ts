import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const fromRoot = (relativePath: string) =>
  fileURLToPath(new URL(relativePath, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@tinyverse\/schema$/, replacement: fromRoot('./packages/schema/src/index.ts') },
      { find: /^@tinyverse\/engine\/cutout$/, replacement: fromRoot('./packages/engine/src/cutout/index.ts') },
      { find: /^@tinyverse\/engine\/export$/, replacement: fromRoot('./packages/engine/src/export/index.ts') },
      { find: /^@tinyverse\/engine\/styles\/toon$/, replacement: fromRoot('./packages/engine/src/styles/toon/index.ts') },
      { find: /^@tinyverse\/engine\/styles\/studio$/, replacement: fromRoot('./packages/engine/src/styles/studio/index.ts') },
      { find: /^@tinyverse\/engine\/addons\/street$/, replacement: fromRoot('./packages/engine/src/addons/street/index.ts') },
      { find: /^@tinyverse\/engine\/addons\/editor$/, replacement: fromRoot('./packages/engine/src/addons/editor/index.ts') },
      { find: /^@tinyverse\/engine$/, replacement: fromRoot('./packages/engine/src/index.ts') },
      { find: /^@tinyverse\/ai$/, replacement: fromRoot('./packages/ai/src/index.ts') },
      { find: /^@tinyverse\/elements\/react$/, replacement: fromRoot('./packages/elements/src/react.tsx') },
      { find: /^@tinyverse\/elements$/, replacement: fromRoot('./packages/elements/src/index.ts') },
      { find: /^@tinyverse\/kit-drink$/, replacement: fromRoot('./kits/drink-kit/src/index.ts') },
      { find: /^@tinyverse\/kit-box$/, replacement: fromRoot('./kits/box-kit/src/index.ts') },
      { find: /^@tinyverse\/kit-cake$/, replacement: fromRoot('./kits/cake-kit/src/index.ts') },
    ],
  },
  test: {
    environment: 'node',
    include: [
      'tests/**/*.test.ts',
      'packages/*/tests/**/*.test.ts',
      'kits/tests/**/*.test.ts',
      'kits/*/tests/**/*.test.ts',
      'apps/*/tests/**/*.test.ts',
    ],
  },
});
