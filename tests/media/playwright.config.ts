import { defineConfig } from "@playwright/test";
/** Checks the in-browser recording reader against FFmpeg. Needs real Chrome, because Playwright's Chromium has no AAC. */
export default defineConfig({
  testDir: ".",
  outputDir: "../../test-results",
  workers: 1,
  reporter: [["list"]],
  use: { channel: "chrome" },
});
