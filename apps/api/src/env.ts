import fs from "node:fs";
import path from "node:path";

let loaded = false;

/**
 * Settings `npm run dev` turns on for local development (PMIS_LOCAL_DEV=true in the API dev script), applied after
 * the repo-root .env so that file can still choose otherwise. Nothing else ever turns them on (ADR 0016).
 */
const LOCAL_DEV_DEFAULTS: Record<string, string> = {
  SMS_PROVIDER: "development",
  DEMO_LOGIN_CODES: "true",
  // Email goes to the local Mailpit from docker compose; read it at http://localhost:8035 (ADR 0020).
  EMAIL_PROVIDER: "smtp",
  SMTP_URL: "smtp://localhost:1035",
  EMAIL_FROM: "PMIS <no-reply@pmis.local>",
  // Seals one-time codes in job payloads (ADR 0020); a fixed development key, never used anywhere else.
  JOBS_ENCRYPTION_KEY: "cG1pcy1kZXYtam9icy1rZXktbm90LWZvci1wcm9kISE=",
  // Links in notification emails open the local web app (ADR 0022).
  APP_URL: "http://localhost:5180",
  // Small pools, so a dev API restarting beside another client stays within a shared pooler's limit (ADR 0024).
  DATABASE_POOL_MAX: "5",
  JOBS_POOL_MAX: "2",
};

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
      break;
    }
    if (path.dirname(dir) === dir) break;
  }
  if (process.env.PMIS_LOCAL_DEV === "true") {
    for (const [key, value] of Object.entries(LOCAL_DEV_DEFAULTS)) process.env[key] ??= value;
  }
}

/**
 * TRUST_PROXY: how many proxies (load balancers) stand in front of the API, so req.ip is the client's address and
 * not a proxy's (ADR 0016). Only a whole number of hops is accepted: anything else ("true", a list) would trust
 * addresses the client writes itself into X-Forwarded-For. Unset or empty trusts no proxy. Throws on anything else,
 * so the API refuses to start.
 */
export function trustProxyHops(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  if (!/^\d{1,2}$/.test(value.trim())) {
    throw new Error(`TRUST_PROXY must be the number of proxies in front of the API (0, 1, 2 ...), not "${value}"`);
  }
  return Number(value.trim());
}
