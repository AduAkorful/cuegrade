import { defineConfig } from "@playwright/test";
/** Real Chrome is needed because Playwright's bundled Chromium can't play AAC. Uses its own port, so a running copy of the app is left alone. */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 2,
  timeout: 60_000,
  reporter: [["list"]],
  use: {
    channel: "chrome",
    baseURL: "http://127.0.0.1:4321",
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    trace: "retain-on-failure",
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
  },
  webServer: {
    command: "THESYS_API_KEY= CUEGRADE_API_KEY= pnpm exec next start -H 127.0.0.1 -p 4321",
    url: "http://127.0.0.1:4321",
    reuseExistingServer: false,
  },
});
