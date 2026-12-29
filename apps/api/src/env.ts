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
  // The schedule converter from docker compose (ADR 0025); when it is not running, MS Project XML still imports.
  SCHEDULE_CONVERTER_URL: "http://localhost:9095",
  // The CAD converter from docker compose (ADR 0037); when it is not running, drawings still upload and download.
  CAD_CONVERTER_URL: "http://localhost:9096",
};

/** The repo root: the directory whose package.json declares the npm workspaces. */
function isRepoRoot(dir: string): boolean {
  try {
    return "workspaces" in JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  } catch {
    return false;
  }
}

/**
 * The repo root above `from` (this file by default), or null when there is none, as in a deployment that ships only
 * the built API: the first directory up whose package.json declares the workspaces. A git worktree inside another
 * checkout (.claude/worktrees) has its own package.json, so it is its own root.
 */
export function findRepoRoot(from: string = __dirname): string | null {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (isRepoRoot(dir)) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * The .env file loadEnv reads: the one in the repo root above `from`, or null when there is no repo root or the root
 * has no .env. A .env anywhere else (apps/api/.env, an outer checkout around a worktree, a home directory above a
 * deployment) is never read.
 */
export function repoEnvFile(from: string = __dirname): string | null {
  const root = findRepoRoot(from);
  if (!root) return null;
  const file = path.join(root, ".env");
  return fs.existsSync(file) ? file : null;
}

/**
 * Loads the repo-root .env once, without overriding variables already set (tests set their own). The root is found
 * from this file, so it works from src (tsx) and from dist (compiled).
 */
export function loadEnv() {
  if (loaded) return;
  loaded = true;
  const envFile = repoEnvFile();
  if (envFile) {
    const before = { ...process.env };
    process.loadEnvFile(envFile);
    Object.assign(process.env, before);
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

/** A timeout in milliseconds from a variable (3 to `maxDigits` digits), or the default when it is not set. Throws on anything else, so the API refuses to start. */
function timeoutFrom(env: NodeJS.ProcessEnv, name: string, fallback: number, maxDigits: number): number {
  const t = env[name]?.trim();
  if (t && !new RegExp(`^\\d{3,${maxDigits}}$`).test(t)) throw new Error(`${name} must be a number of milliseconds, not "${t}"`);
  return t ? Number(t) : fallback;
}

/** A converter service's address, without its trailing slash; null when unset. Throws on a value that is not a URL. */
function serviceUrlFrom(env: NodeJS.ProcessEnv, name: string): string | null {
  const raw = env[name]?.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${name} must be an http or https URL, not "${raw}"`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error(`${name} must be an http or https URL, not "${raw}"`);
  return raw.replace(/\/+$/, "");
}

/** How long the API waits for the schedule converter by default: a little longer than the converter's own limit. */
export const SCHEDULE_CONVERTER_TIMEOUT_MS = 90_000;

/**
 * SCHEDULE_CONVERTER_URL: the schedule converter service (ADR 0025), for example http://localhost:9095. Optional:
 * without it only MS Project XML imports, and other schedule formats say conversion is unavailable.
 * SCHEDULE_CONVERTER_TIMEOUT_MS: how long one conversion may take, in milliseconds. Throws on a value that is not a
 * URL or a number, so the API refuses to start.
 */
export function scheduleConverterConfig(env: NodeJS.ProcessEnv = process.env): { url: string | null; timeoutMs: number } {
  return { url: serviceUrlFrom(env, "SCHEDULE_CONVERTER_URL"), timeoutMs: timeoutFrom(env, "SCHEDULE_CONVERTER_TIMEOUT_MS", SCHEDULE_CONVERTER_TIMEOUT_MS, 7) };
}

/** How long one PDF conversion may take by default: longer than the service's own limit, which answers with a message. */
export const PDF_CONVERTER_TIMEOUT_MS = 270_000;

/**
 * PDF_CONVERTER_URL: the PDF converter service (ADR 0048), for example http://localhost:9097. Optional: without it a
 * PDF or photo of a BOQ cannot be read and the import says so. PDF_CONVERTER_TIMEOUT_MS: how long one conversion may take, in
 * milliseconds. Throws on a value that is not a URL or a number, so the API refuses to start.
 */
export function pdfConverterConfig(env: NodeJS.ProcessEnv = process.env): { url: string | null; timeoutMs: number } {
  return { url: serviceUrlFrom(env, "PDF_CONVERTER_URL"), timeoutMs: timeoutFrom(env, "PDF_CONVERTER_TIMEOUT_MS", PDF_CONVERTER_TIMEOUT_MS, 7) };
}

/** How long one GST lookup may take by default: the provider's own answers are slow, about six seconds. */
export const GST_LOOKUP_TIMEOUT_MS = 20_000;
/** The lookup provider's host when GST_LOOKUP_API_HOST is not set (ADR 0035). */
export const GST_LOOKUP_DEFAULT_HOST = "gst-insights-api.p.rapidapi.com";

/**
 * GST_LOOKUP_API_KEY: the key of the GSTIN lookup provider (ADR 0035). Optional: without it a GSTIN in an import is
 * stored as it is and the details are left for people to type. Secret; set it in the repo-root .env or the host's
 * dashboard, never in code.
 * GST_LOOKUP_API_HOST: the provider's host, a name without scheme or path (default GST_LOOKUP_DEFAULT_HOST).
 * GST_LOOKUP_TIMEOUT_MS: how long one lookup may take, in milliseconds. Throws on a value that is not a host name or
 * a number, so the API refuses to start.
 */
export function gstLookupConfig(env: NodeJS.ProcessEnv = process.env): { apiKey: string | null; host: string; timeoutMs: number } {
  const host = env.GST_LOOKUP_API_HOST?.trim() || GST_LOOKUP_DEFAULT_HOST;
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error(`GST_LOOKUP_API_HOST must be a host name such as ${GST_LOOKUP_DEFAULT_HOST}, not "${host}"`);
  return { apiKey: env.GST_LOOKUP_API_KEY?.trim() || null, host, timeoutMs: timeoutFrom(env, "GST_LOOKUP_TIMEOUT_MS", GST_LOOKUP_TIMEOUT_MS, 6) };
}

/** How long the API waits for the CAD converter by default: a little longer than the converter's own limit of 120 s. */
export const CAD_CONVERTER_TIMEOUT_MS = 150_000;

/**
 * CAD_CONVERTER_URL: the cad-converter service (ADR 0037), for example http://localhost:9096. Optional: without it,
 * drawings upload and download, and the version says the preview is not available.
 * CAD_CONVERTER_TIMEOUT_MS: how long one derivation may take. Throws on a value that is not a URL or a number.
 */
export function cadConverterConfig(env: NodeJS.ProcessEnv = process.env): { url: string | null; timeoutMs: number } {
  return { url: serviceUrlFrom(env, "CAD_CONVERTER_URL"), timeoutMs: timeoutFrom(env, "CAD_CONVERTER_TIMEOUT_MS", CAD_CONVERTER_TIMEOUT_MS, 7) };
}
