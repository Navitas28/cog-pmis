/**
 * The help video manifest (docs/guides/videos.json, docs/generate-video.md decision 7) is valid, and every route a video
 * names is a page of the router, so renaming a route breaks the build instead of a video's play button.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { helpVideoManifestSchema } from "@pmis/shared";
import type { AnyRoute } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { routeTree } from "@/router";
import { normaliseRoutePath } from "./help-model";

const MANIFEST = fileURLToPath(new URL("../../../../../docs/guides/videos.json", import.meta.url));

function routerPaths(): Set<string> {
  const paths = new Set<string>();
  const walk = (route: AnyRoute) => {
    if (route.options && "path" in route.options && route.options.path !== undefined) paths.add(normaliseRoutePath(route.fullPath));
    for (const child of Object.values((route.children ?? {}) as Record<string, AnyRoute>)) walk(child);
  };
  walk(routeTree as unknown as AnyRoute);
  return paths;
}

describe("help video manifest", () => {
  const manifest = helpVideoManifestSchema.parse(JSON.parse(readFileSync(MANIFEST, "utf8")));
  const paths = routerPaths();

  it("lists the pilot", () => {
    expect(manifest.videos.map((v) => v.id)).toContain("3.3");
  });

  it.each(manifest.videos.map((v) => [v.id, v.routes] as const))("video %s names only pages of the router", (_id, routes) => {
    const unknown = routes.filter((r) => !paths.has(r));
    expect(unknown, `not in apps/web/src/router.tsx: ${unknown.join(", ")}`).toEqual([]);
  });
});
