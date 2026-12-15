/**
 * ADR 0029: every `routes` entry in a walkthrough step's front matter is a page of the router, so renaming a route
 * breaks the build instead of a tester's "?" button.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { helpStepFrontMatterSchema } from "@pmis/shared";
import type { AnyRoute } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { routeTree } from "@/router";
import { normaliseRoutePath } from "./help-model";

const WALKTHROUGH = fileURLToPath(new URL("../../../../../docs/guides/walkthrough/", import.meta.url));

/** The full path of every page: routes with a path of their own (not pathless layouts), as the guides write them. */
function routerPaths(): Set<string> {
  const paths = new Set<string>();
  const walk = (route: AnyRoute) => {
    if (route.options && "path" in route.options && route.options.path !== undefined) paths.add(normaliseRoutePath(route.fullPath));
    for (const child of Object.values((route.children ?? {}) as Record<string, AnyRoute>)) walk(child);
  };
  walk(routeTree as unknown as AnyRoute);
  return paths;
}

function stepFiles() {
  return readdirSync(WALKTHROUGH)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((file) => {
      const text = readFileSync(WALKTHROUGH + file, "utf8");
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
      if (!front) throw new Error(`${file} has no front matter`);
      return { file, front: helpStepFrontMatterSchema.parse(parse(front[1]!)) };
    });
}

describe("walkthrough routes (ADR 0029)", () => {
  const paths = routerPaths();
  const steps = stepFiles();

  it("reads the router and the step files", () => {
    expect(paths.has("/projects/$projectId/boq")).toBe(true);
    expect(paths.has("/projects/$projectId")).toBe(true);
    expect(paths.has("/")).toBe(true);
    expect(steps.length).toBeGreaterThan(10);
  });

  it.each(stepFiles().map((s) => [s.file, s.front.routes] as const))("%s names only pages of the router", (_file, routes) => {
    const unknown = routes.filter((r) => !paths.has(r));
    expect(unknown, `not in apps/web/src/router.tsx: ${unknown.join(", ")}`).toEqual([]);
  });
});
