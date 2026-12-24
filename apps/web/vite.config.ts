import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Read VITE_* settings (for example VITE_MAPTILER_KEY) from the repo-root .env, next to the API's settings.
  envDir: "../..",
  // MapLibre's worker is an ES module (imported with ?worker&url in components/map/MapView.tsx).
  worker: { format: "es" },
  build: {
    rollupOptions: {
      output: {
        // One copy of three for the 3D space and the drawing viewer (ADR 0038): both import it, so Rollup would otherwise
        // pick one of their chunks to hold it.
        manualChunks(id: string) {
          if (/node_modules\/(three|@react-three|three-stdlib|three-mesh-bvh|troika-[a-z-]+|postprocessing|maath|meshline|camera-controls|@mediapipe|its-fine|react-use-measure)\//.test(id)) return "three-vendor";
          return undefined;
        },
      },
    },
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // WEB_PORT and API_PORT let a second stack (for example end-to-end tests on their own database) run beside `npm run dev`.
  server: {
    port: Number(process.env.WEB_PORT ?? 5180),
    proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 3101}` },
  },
});
