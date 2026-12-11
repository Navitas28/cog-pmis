import { tmpdir } from "node:os";
import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    env: { DATABASE_URL: "postgres://pmis:pmis@localhost:5440/pmis_test", NODE_ENV: "test", STORAGE_DIR: `${tmpdir()}/pmis-test-storage` },
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
