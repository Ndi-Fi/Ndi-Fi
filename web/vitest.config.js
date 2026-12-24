import { defineConfig } from 'vitest/config';

// Component tests (jsdom + Testing Library). They live in specs/ as *.spec.js
// so `npm test` (node --test, which picks up *.test.js and test/**) keeps
// running only the dependency-free unit tests.
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['specs/**/*.spec.js'],
    setupFiles: ['specs/setup.js'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov', 'json-summary'],
      reportsDirectory: 'coverage',
      include: ['components/**/*.js', 'errors/**/*.js', 'wallet/**/*.js'],
      exclude: ['**/*.test.js', '**/*.stories.js'],
    },
  },
});
