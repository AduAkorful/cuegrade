import { defineConfig } from "@playwright/test";
/** Drives the UI against the disposable sandbox OBS (pnpm obs:start). Never points at port 4455. */
export default defineConfig({
  testDir: ".",
  outputDir: "../../test-results",
  workers: 1,
  timeout: 240_000,
  reporter: [["list"]],
  use: {
    actionTimeout: 20_000,
    channel: "chrome",
    baseURL: "http://127.0.0.1:4320",
    viewport: { width: 1440, height: 900 },
    trace: "off",
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
  },
  webServer: {
    command: "THESYS_API_KEY= CUEGRADE_API_KEY= pnpm exec next start -H 127.0.0.1 -p 4320",
    url: "http://127.0.0.1:4320",
    cwd: "../..",
  },
});
