import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";
import { testDatabaseName } from "./test/test-database.mts";

export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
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
    },
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
