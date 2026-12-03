import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    clearMocks: true,
    restoreMocks: true,
    testTimeout: 60000
  }
});
