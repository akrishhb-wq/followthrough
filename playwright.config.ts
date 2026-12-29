import { defineConfig, devices } from "@playwright/test";

const env = { DEMO: "1", DATA_DIR: ".data/e2e", APP_URL: "http://localhost:3100", APP_SECRET: "e2e-only-secret-that-is-long-enough", ADMIN_EMAILS: "admin@example.com", CRON_SECRET: "e2e-cron" };

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: env.APP_URL,
    trace: "retain-on-failure",
    permissions: ["camera"],
    // CHROMIUM_PATH uses a browser you already have instead of downloading one.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  },
  projects: [
    { name: "setup", testMatch: "*.setup.ts" },
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, dependencies: ["setup"] },
    { name: "phone", use: { ...devices["Pixel 7"] }, grep: /@phone/, dependencies: ["setup"] },
  ],
  // A fresh, seeded database for every run. Needs `npm run build` first.
  webServer: {
    command: `node -e "require('fs').rmSync('.data/e2e',{recursive:true,force:true})" && npm run seed && npx next start -p 3100`,
    url: `${env.APP_URL}/api/health`,
    env,
    timeout: 90_000,
  },
});
