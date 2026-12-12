import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Unit tests of pure screen logic (no browser): the end-to-end tests cover the screens themselves. */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
