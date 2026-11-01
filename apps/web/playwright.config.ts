import { defineConfig } from "@playwright/test";

/**
 * End-to-end + accessibility tests. They drive the real built UI against the real API and a real
 * PostgreSQL. `channel: "msedge"` uses the Edge that ships with Windows, so no browser download is needed;
 * in CI/Docker set E2E_CHANNEL=chromium.
 */
const API_PORT = 3211;
const WEB_PORT = 4173;
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? `http://127.0.0.1:${WEB_PORT}`,
    channel: process.env.E2E_CHANNEL ?? "msedge",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // E2E_BASE_URL: test an already-running (throw-away!) stack, for example the Docker one, instead of starting dev servers
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        {
          command:
            "pnpm --filter @financer/api dev:reset && pnpm --filter @financer/api exec tsx src/server.ts",
          cwd: "../..",
          port: API_PORT,
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            NODE_ENV: "development",
            PORT: String(API_PORT),
            HOST: "127.0.0.1",
            DATABASE_URL:
              process.env.DATABASE_URL ?? "postgres://financer:dev-only-password@127.0.0.1:55433/financer",
            LOG_LEVEL: "warn",
            // every test signs in through the API; the production limit of 10 a minute would stop the run
            LOGIN_RATE_LIMIT_PER_MINUTE: "1000",
            // a second household in one window (the no-spill spec) needs registration to be open; every other spec leaves it as it is
            ...(process.env.REGISTRATION ? { REGISTRATION: process.env.REGISTRATION } : {}),
            // the speech model folder, when this computer has one (the voice tests use it)
            SPEECH_MODELS_DIR: process.env.SPEECH_MODELS_DIR ?? "",
          },
        },
        {
          command: `pnpm --filter @financer/web exec vite preview --port ${WEB_PORT} --host 127.0.0.1`,
          cwd: "../..",
          port: WEB_PORT,
          reuseExistingServer: false,
          timeout: 60_000,
          env: { API_URL: `http://127.0.0.1:${API_PORT}` },
        },
      ],
});
