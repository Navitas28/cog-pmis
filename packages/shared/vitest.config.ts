import { defineConfig } from "vitest/config";

/** Unit tests of the shared schemas (no database, no network). */
export default defineConfig({
  test: { include: ["src/**/*.test.ts", "test/**/*.test.ts"], environment: "node" },
});
