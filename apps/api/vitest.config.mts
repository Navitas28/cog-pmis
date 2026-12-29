import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";
import { testDatabaseName } from "./test/test-database.mts";

export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    setupFiles: ["test/clock-setup.ts"],
    env: {
      DATABASE_URL: `postgres://pmis:pmis@localhost:5440/${testDatabaseName()}`,
      NODE_ENV: "test",
      // Local S3-compatible server from docker compose, on its own bucket.
      S3_ENDPOINT: "http://localhost:9010",
      S3_PUBLIC_ENDPOINT: "",
      S3_REGION: "us-east-1",
      S3_BUCKET: "pmis-files-test",
      S3_ACCESS_KEY_ID: "pmis-dev-access",
      S3_SECRET_ACCESS_KEY: "pmis-dev-secret-not-for-production",
      S3_FORCE_PATH_STYLE: "true",
      // Never a real SMS provider, whatever the repo-root .env says: tests opt in to the development provider and the
      // on-screen codes of demo tenants, and read codes from the answers (ADR 0016).
      SMS_PROVIDER: "development",
      DEMO_LOGIN_CODES: "true",
      MSG91_AUTH_KEY: "",
      MSG91_TEMPLATE_ID: "",
      MSG91_SENDER_ID: "",
      // Email through the local Mailpit from docker compose, never a real mail server (ADR 0020).
      EMAIL_PROVIDER: "smtp",
      SMTP_URL: "smtp://localhost:1035",
      EMAIL_FROM: "PMIS Test <no-reply@pmis.test>",
      MAILPIT_URL: "http://localhost:8035",
      // The assistant has no language model in tests, so none reaches Google (ADR 0044).
      GEMINI_API_KEY: "",
      JOBS_WORKERS: "true",
      JOBS_POLL_SECONDS: "2",
      // A fixed test key for secrets sealed in job payloads (ADR 0020).
      JOBS_ENCRYPTION_KEY: "cG1pcy1kZXYtam9icy1rZXktbm90LWZvci1wcm9kISE=",
    },
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
