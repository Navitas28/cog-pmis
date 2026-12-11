import fs from "node:fs";
import path from "node:path";

let loaded = false;

/**
 * Loads the repo-root .env once, without overriding variables already set (tests set their own).
 * Walks up from this file, so it works from src (tsx) and from dist (compiled).
 */
export function loadEnv() {
  if (loaded) return;
  loaded = true;
  for (let dir = __dirname; ; dir = path.dirname(dir)) {
    const envFile = path.join(dir, ".env");
    if (fs.existsSync(envFile)) {
      const before = { ...process.env };
      process.loadEnvFile(envFile);
      Object.assign(process.env, before);
      return;
    }
    if (path.dirname(dir) === dir) return;
  }
}
