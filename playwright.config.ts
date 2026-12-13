import { defineConfig } from "@playwright/test";
import { converterUrl } from "./e2e/converter";

/**
 * End-to-end tests start their own stack (docs/backlog-shortcuts.md A2): a fresh `pmis_e2e` database on the local
 * Postgres and the `pmis-files-e2e` bucket on the local S3 server (both from docker compose), with an API and a web
 * server on ports of their own, so `npm run dev` can keep running beside them.
 * Every setting the API reads is set here, so nothing in the repo-root .env (Supabase, the production bucket) applies.
 * Set E2E_BASE_URL to run the tests against a stack that is already running instead.
 * E2E_API_PORT, E2E_WEB_PORT, E2E_DATABASE and E2E_BUCKET move the stack, so several checkouts can run side by side.
 * The schedule converter is the docker compose service (E2E_CONVERTER_URL moves it); the run goes on without it, and the
 * tests that need it skip (e2e/global-setup.ts).
 */
const API_PORT = Number(process.env.E2E_API_PORT || 3111);
const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5190);

const apiEnv = {
  PORT: String(API_PORT),
  DATABASE_URL: `postgres://pmis:pmis@localhost:5440/${process.env.E2E_DATABASE || "pmis_e2e"}`,
  S3_ENDPOINT: "http://localhost:9010",
  S3_PUBLIC_ENDPOINT: "",
  S3_REGION: "us-east-1",
  S3_BUCKET: process.env.E2E_BUCKET || "pmis-files-e2e",
  S3_ACCESS_KEY_ID: "pmis-dev-access",
  S3_SECRET_ACCESS_KEY: "pmis-dev-secret-not-for-production",
  S3_FORCE_PATH_STYLE: "true",
  // The development SMS provider and on-screen demo codes, whatever the repo-root .env says: no real SMS from
  // end-to-end tests (ADR 0016).
  SMS_PROVIDER: "development",
  DEMO_LOGIN_CODES: "true",
  MSG91_AUTH_KEY: "",
  MSG91_TEMPLATE_ID: "",
  MSG91_SENDER_ID: "",
  // Email through the local Mailpit from docker compose, never a real mail server; e2e/mailbox.ts reads it (ADR 0020).
  EMAIL_PROVIDER: "smtp",
  SMTP_URL: "smtp://localhost:1035",
  EMAIL_FROM: "PMIS <no-reply@pmis.e2e>",
  // Notification emails link to the web app of this stack (ADR 0022).
  APP_URL: `http://localhost:${WEB_PORT}`,
  // The schedule converter from docker compose (ADR 0025), for MPP, XER, P6 XML and MPX schedules.
  SCHEDULE_CONVERTER_URL: converterUrl(),
  JOBS_WORKERS: "true",
  JOBS_POLL_SECONDS: "1",
  // A fixed test key for secrets sealed in job payloads (ADR 0020).
  JOBS_ENCRYPTION_KEY: "cG1pcy1kZXYtam9icy1rZXktbm90LWZvci1wcm9kISE=",
};

const external = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "e2e",
  // Checks the schedule converter is up; tests that need it skip with the reason when it is not (e2e/global-setup.ts).
  globalSetup: "./e2e/global-setup.ts",
  timeout: 60_000,
  // Saves that wait on the API (an alignment's PostGIS work, a settings save) can take over the 5 s default when the
  // machine is busy with other work; a wrong result still fails, only a slow one is given more time.
  expect: { timeout: 15_000 },
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: external ?? `http://localhost:${WEB_PORT}`,
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: external
    ? undefined
    : [
        {
          // Builds the shared package, prepares the database and bucket, then builds and starts the API.
          command: "npm run build -w @pmis/shared && npm run e2e:serve -w @pmis/api",
          url: `http://localhost:${API_PORT}/api/v1/auth/me`,
          env: apiEnv,
          reuseExistingServer: false,
          timeout: 180_000,
          gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
        },
        {
          // Vite allows one dev server per project by default; --bypass-lock lets this one run beside `npm run dev`.
          // Vite runs directly, not through npm, so stopping it at teardown does not print an npm lifecycle error.
          command: "node node_modules/vite/bin/vite.js --strictPort --bypass-lock",
          cwd: "apps/web",
          url: `http://localhost:${WEB_PORT}`,
          env: { WEB_PORT: String(WEB_PORT), API_PORT: String(API_PORT) },
          reuseExistingServer: false,
          timeout: 60_000,
          gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
        },
      ],
});
