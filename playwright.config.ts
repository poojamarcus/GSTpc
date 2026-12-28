import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  timeout: 60_000,
  reporter: "list",
  use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure" },
  // Runs against the built app: npm run build first.
  webServer: [
    { command: "node tests/e2e/pwned-stub.mjs", port: 3199 },
    {
      command: `npx next start -H 127.0.0.1 -p ${PORT}`,
      url: `http://127.0.0.1:${PORT}/sign-in`,
      env: { APP_URL: `http://127.0.0.1:${PORT}`, PWNED_PASSWORDS_URL: "http://127.0.0.1:3199", CRON_SECRET: "end-to-end-test-secret-000000000001" },
    },
  ],
});
