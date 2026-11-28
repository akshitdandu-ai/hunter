import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    // Integration tests share one Postgres database, so run files serially.
    fileParallelism: false,
    env: { HTTP_BACKOFF_MS: '0', TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5433/gtm_radar_test' },
  },
});
