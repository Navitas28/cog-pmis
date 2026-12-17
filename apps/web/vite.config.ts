import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/**
 * The WebAssembly that reads DWG files (ADR 0036), served at /libredwg/libredwg-web.wasm: from the package in development,
 * and written into the build next to the app. It is only fetched when someone opens a DWG file.
 */
function libredwgWasm(): Plugin {
  const file = path.join(path.dirname(createRequire(import.meta.url).resolve("@mlightcad/libredwg-web")), "..", "wasm", "libredwg-web.wasm");
  const route = "/libredwg/libredwg-web.wasm";
  return {
    name: "libredwg-wasm",
    configureServer(server) {
      server.middlewares.use(route, (_req, res) => {
        res.setHeader("content-type", "application/wasm");
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: route.slice(1), source: readFileSync(file) });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), libredwgWasm()],
  // Read VITE_* settings (for example VITE_MAPTILER_KEY) from the repo-root .env, next to the API's settings.
  envDir: "../..",
  // MapLibre's worker is an ES module (imported with ?worker&url in components/map/MapView.tsx).
  worker: { format: "es" },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // WEB_PORT and API_PORT let a second stack (for example end-to-end tests on their own database) run beside `npm run dev`.
  server: {
    port: Number(process.env.WEB_PORT ?? 5180),
    proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 3101}` },
  },
});
