import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // tsconfig keeps JSX for Next to compile; tests need it compiled here.
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./', import.meta.url)) },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: [],
    exclude: ['node_modules', '.next'],
    // next-intl imports next/navigation without an extension, which Node's ESM
    // resolver rejects; let Vite resolve it.
    server: { deps: { inline: ['next-intl'] } },
  },
});
