import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import e2e from "./playwright.config";
import { SCALE, VIEWPORT } from "./tools/help-videos/recorder";

/**
 * The recording runs on a production build of the web app (`vite build`, then `vite preview` on the same port, with
 * the same /api proxy), as a customer sees it: the development server adds tools such as the "Demo users:" row on the
 * sign-in page (docs/generate-video.md, decision 6). The API is the end-to-end stack's.
 */
function productionWeb(servers: PlaywrightTestConfig["webServer"]) {
  if (!Array.isArray(servers)) return servers;
  const port = Number(process.env.E2E_WEB_PORT || 5190);
  return servers.map((s) =>
    s.cwd === "apps/web"
      ? { ...s, command: `node node_modules/vite/bin/vite.js build --logLevel warn && node node_modules/vite/bin/vite.js preview --strictPort --port ${port}`, timeout: 240_000 }
      : s,
  );
}

/**
 * Records the customer help videos (docs/generate-video.md) on the end-to-end stack of playwright.config.ts.
 * Run through `npm run videos:render -- <number>`, which moves the stack to its own ports, database and bucket.
 */
export default defineConfig({
  ...e2e,
  webServer: productionWeb(e2e.webServer),
  testDir: "e2e/videos",
  testMatch: /\.video\.ts$/,
  // No converter check: only the schedule import videos (3.6, 4.x) use the converter, and they fail on their own without it.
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
