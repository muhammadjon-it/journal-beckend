import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Database cases use production-cost password hashing and several HTTP transactions.
    testTimeout: 30_000,
    env: {
      // Never inherit the application's DATABASE_URL: opt-in DB tests mutate fixtures.
      DATABASE_URL: process.env.JOURNAL_TEST_DATABASE_URL ?? 'postgresql://journal:journal@127.0.0.1:5432/journal_test',
      JWT_ACCESS_SECRET: 'test-only-access-key-at-least-32-characters',
      JWT_REFRESH_SECRET: 'test-only-refresh-key-at-least-32-characters',
      JWT_ACCESS_TTL: '1h',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_MAX: '10000',
    },
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/modules/time-balance/**/*.ts', 'src/modules/payroll/**/*.ts'],
    },
  },
});
