import fs from "node:fs";
import path from "node:path";
import express, { type RequestHandler } from "express";

/** Vite's content-hashed files: a new build gives them new names, so browsers keep them for a year. */
const HASHED_CACHE = "public, max-age=31536000, immutable";
/** Other files of the build (favicon.svg, geo/india-boundary.geojson): same name in every build, so an hour. */
const PLAIN_CACHE = "public, max-age=3600";
/** index.html is checked on every load, so a new deploy is picked up at once. */
const INDEX_CACHE = "no-cache";

/**
 * WEB_DIST_DIR: the built web app (apps/web/dist), served by the API in a deployment (docs/plans/docker-deployment.md,
 * section 4.5). Unset or empty means the API serves no web: development (Vite serves it), tests and an API-only
 * deployment. A folder without index.html is a mistake and throws, so the API refuses to start.
 */
export function webDistDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.WEB_DIST_DIR?.trim();
  if (!configured) return null;
  const dir = path.resolve(configured);
  if (!fs.existsSync(path.join(dir, "index.html"))) {
    throw new Error(`Web app not found: ${path.join(dir, "index.html")} does not exist (WEB_DIST_DIR)`);
  }
  return dir;
}

/** True for /api and everything under it, which always goes to Nest. */
const isApiPath = (p: string) => p === "/api" || p.startsWith("/api/");

/**
 * Serves the built web app from `dir`: real files with their cache headers, and index.html for any other page the
 * browser asks for, so TanStack Router handles deep links. Paths under /api and missing files under /assets fall
 * through to Nest, which answers 404.
 * Not yet: response compression and security headers (CSP), see the open risks in docs/plans/docker-deployment.md.
 */
export function webAppHandlers(dir: string): RequestHandler[] {
  const assetsDir = path.join(dir, "assets") + path.sep;
  const index = path.join(dir, "index.html");
  const files = express.static(dir, {
    index: false,
    fallthrough: true,
    redirect: false,
    cacheControl: false,
    setHeaders: (res, file) => res.setHeader("Cache-Control", file.startsWith(assetsDir) ? HASHED_CACHE : PLAIN_CACHE),
  });
  const skipApi: RequestHandler = (req, res, next) => (isApiPath(req.path) ? next() : files(req, res, next));
  const spaFallback: RequestHandler = (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (isApiPath(req.path) || req.path.startsWith("/assets/")) return next();
    // A browser loading a page says text/html; fetch, scripts and images do not, and get a 404 for a missing file.
    if (!req.get("Accept")?.includes("text/html")) return next();
    res.setHeader("Cache-Control", INDEX_CACHE);
    res.vary("Accept");
    res.sendFile(index, (err) => {
      if (err && !res.headersSent) next(err);
    });
  };
  return [skipApi, spaFallback];
}
