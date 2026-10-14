import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // tests share one real PostgreSQL; run files one at a time so they never fight over it
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      DATABASE_URL:
        process.env.DATABASE_URL ?? "postgres://financer:dev-only-password@127.0.0.1:55433/financer",
      NODE_ENV: "test",
    },
  },
});
