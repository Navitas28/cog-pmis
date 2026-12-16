import { defineConfig } from "@playwright/test";
import e2e from "./playwright.config";
import { SCALE, VIEWPORT } from "./tools/help-videos/recorder";

/**
 * Records the customer help videos (docs/generate-video.md) on the end-to-end stack of playwright.config.ts.
 * Run through `npm run videos:render -- <number>`, which moves the stack to its own ports, database and bucket.
 */
export default defineConfig({
  ...e2e,
  testDir: "e2e/videos",
  testMatch: /\.video\.ts$/,
  // The videos need no schedule converter.
  globalSetup: undefined,
  // One recording at a time, so frames are never starved of CPU.
  workers: 1,
  retries: 0,
  projects: [
    {
      name: "videos",
      use: {
        ...e2e.use,
        channel: "chrome",
        viewport: VIEWPORT,
        deviceScaleFactor: SCALE,
        reducedMotion: "no-preference",
        // Without the forced scale factor the screencast sends frames at CSS pixels; with it, at device pixels.
        launchOptions: { args: [`--force-device-scale-factor=${SCALE}`, "--force-color-profile=srgb"] },
        // A step whose element never comes fails the recording instead of hanging it.
        actionTimeout: 15_000,
        screenshot: "off",
        trace: "off",
        video: "off",
      },
    },
  ],
});
