import fs from "node:fs";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import { loadEnv } from "../env";
import * as schema from "./schema";

/**
 * Database URL: from the environment, else from the repo-root .env (Supabase), else the local Docker database.
 * Tests set DATABASE_URL explicitly, so they never touch Supabase.
 */
function loadDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  loadEnv();
  return process.env.DATABASE_URL ?? "postgres://pmis:pmis@localhost:5440/pmis";
}

export const DATABASE_URL = loadDatabaseUrl();
export const databaseLabel = (url = DATABASE_URL) => new URL(url).host;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const isLocalDatabase = (url = DATABASE_URL) => LOCAL_HOSTS.has(new URL(url).hostname);

/** Supabase's shared pooler in transaction mode: a server connection only for the length of each transaction (ADR 0024). */
export const isTransactionPooler = (url: string) => /\.pooler\.supabase\.com$/.test(new URL(url).hostname) && new URL(url).port === "6543";

/**
 * The connection for work that keeps one database session per client: pg-boss and migrations (ADR 0024).
 * DIRECT_DATABASE_URL, for Supabase its direct connection (or the session pooler, port 5432, on IPv4-only networks);
 * without it, DATABASE_URL, which is right for the local database and any server without a transaction pooler.
 * Refuses to fall back to a transaction pooler, so jobs and migrations never run through one by accident.
 */
export function directDatabaseUrl(env: NodeJS.ProcessEnv = process.env, url = DATABASE_URL): string {
  const direct = env.DIRECT_DATABASE_URL?.trim();
  if (direct) return direct;
  if (isTransactionPooler(url)) {
    throw new Error(
      "DATABASE_URL is Supabase's transaction pooler (port 6543). Set DIRECT_DATABASE_URL to the direct connection, or the session pooler (port 5432), for background jobs and migrations.",
    );
  }
  return url;
}

/** Which pool a configuration is for: the API's requests, or pg-boss and migrations on the direct connection. */
export type PoolRole = "api" | "direct";

const POOL_DEFAULTS: Record<PoolRole, { max: number; maxSetting: string; applicationName: string }> = {
  api: { max: 10, maxSetting: "DATABASE_POOL_MAX", applicationName: "pmis-api" },
  direct: { max: 3, maxSetting: "JOBS_POOL_MAX", applicationName: "pmis-jobs" },
};

function poolMax(role: PoolRole, env: NodeJS.ProcessEnv): number {
  const { max, maxSetting } = POOL_DEFAULTS[role];
  const value = env[maxSetting]?.trim();
  if (!value) return max;
  if (!/^\d{1,3}$/.test(value) || Number(value) < 1) throw new Error(`${maxSetting} must be a whole number of connections, at least 1, not "${value}"`);
  return Number(value);
}

const SUPABASE_HOST = /\.supabase\.(com|co)$/;
const SUPABASE_CA_FILE = "certs/supabase-root-2021.crt";
const URL_TLS_PARAMS = ["ssl", "sslmode", "sslrootcert", "sslcert", "sslkey"];

/** Finds a file shipped with the API package, from src (tsx) and from dist (compiled). */
function packageFile(relative: string): string {
  for (let dir = __dirname; ; dir = path.dirname(dir)) {
    const file = path.join(dir, relative);
    if (fs.existsSync(file)) return file;
    if (path.dirname(dir) === dir) throw new Error(`${relative} not found above ${__dirname}`);
  }
}

/** The CA that verifies a remote database server, and where it comes from (for messages). */
type DatabaseCa = { file: string; setting: string } | { file: undefined; setting: "the system trust store" };

/** DATABASE_CA_CERT, else the pinned Supabase root CA for Supabase hosts, else the system trust store. */
function databaseCa(url: string, env: NodeJS.ProcessEnv): DatabaseCa {
  const configured = env.DATABASE_CA_CERT;
  if (configured) {
    // npm scripts run from different directories, so a relative path would point somewhere unexpected.
    if (!path.isAbsolute(configured)) throw new Error(`DATABASE_CA_CERT must be an absolute path: ${configured}`);
    return { file: configured, setting: `DATABASE_CA_CERT (${configured})` };
  }
  if (SUPABASE_HOST.test(new URL(url).hostname)) {
    const file = packageFile(SUPABASE_CA_FILE);
    return { file, setting: `the pinned Supabase root CA (${file})` };
  }
  return { file: undefined, setting: "the system trust store" };
}

function readCa(ca: DatabaseCa & { file: string }): string {
  let pem: string;
  try {
    pem = fs.readFileSync(ca.file, "utf8");
  } catch (e) {
    throw new Error(`Cannot read the database CA certificate from ${ca.setting}: ${(e as Error).message}`, {
      cause: e,
    });
  }
  if (!pem.includes("BEGIN CERTIFICATE")) throw new Error(`${ca.setting} is not a PEM certificate`);
  return pem;
}

/**
 * The local Docker database has no TLS. Every other database is reached over TLS with the server certificate verified
 * (docs/backlog-shortcuts.md A1, apps/api/certs/README.md).
 */
export function poolConfig(url = DATABASE_URL, env: NodeJS.ProcessEnv = process.env, role: PoolRole = "api"): PoolConfig {
  const config: PoolConfig = {
    connectionString: url,
    max: poolMax(role, env),
    application_name: POOL_DEFAULTS[role].applicationName,
    // A request waits at most this long for a free connection, then fails (503) instead of hanging (ADR 0024).
    connectionTimeoutMillis: 10_000,
    // Idle connections are closed before a pooler or firewall drops them.
    idleTimeoutMillis: 15_000,
    keepAlive: true,
    // A query that runs this long is abandoned on our side; statement_timeout on the database role stops it there.
    query_timeout: 60_000,
  };
  if (isLocalDatabase(url)) return config;
  // pg lets TLS parameters in the URL replace the ssl option, which would silently drop verification.
  const params = new URL(url).searchParams;
  const urlParams = URL_TLS_PARAMS.filter((p) => params.has(p));
  if (urlParams.length) {
    throw new Error(`Remove ${urlParams.join(", ")} from DATABASE_URL: the API always verifies TLS to the database`);
  }
  const ca = databaseCa(url, env);
  return { ...config, ssl: ca.file ? { rejectUnauthorized: true, ca: readCa(ca) } : { rejectUnauthorized: true } };
}

/** Node error codes for a server certificate that cannot be verified. */
const CERT_VERIFY_ERRORS = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_UNTRUSTED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

/**
 * Opens one connection, so a bad database setting fails at startup with a clear message instead of on the first request.
 * A server certificate that cannot be verified is reported with the host and the CA it was checked against.
 * `url` and `env` must be the ones the pool was configured from.
 */
export async function checkDatabaseConnection(
  pool: Pool,
  url = DATABASE_URL,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  try {
    await pool.query("select 1");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (!code || !CERT_VERIFY_ERRORS.has(code)) throw e;
    const host = new URL(pool.options.connectionString ?? url).host;
    throw new Error(
      `Database server certificate for ${host} could not be verified against ${databaseCa(url, env).setting} ` +
        `(${(e as Error).message}). Set DATABASE_CA_CERT to the PEM file of the CA that signed it.`,
      { cause: e },
    );
  }
}

/**
 * Errors of lost connections (the pooler, the network or a database restart closed one) are logged, not thrown:
 * without a listener node-postgres crashes the process. Every connection gets its own listener for its whole life,
 * because the pool's listens only while it is idle, and a connection in use can lose its server too (a transaction
 * between two queries when the database restarts): its caller gets the error from its next query. The pool replaces
 * lost connections.
 */
export function newPool(config: PoolConfig): Pool {
  const pool = new Pool(config);
  const name = String(config.application_name);
  pool.on("connect", (client) => client.on("error", (e) => console.error(`Database connection lost (${name}): ${e.message}`)));
  // The pool also reports an idle connection's error, which the connection's own listener has logged already.
  pool.on("error", () => {});
  return pool;
}

export function createDb(url = DATABASE_URL, role: PoolRole = "api") {
  const pool = newPool(poolConfig(url, process.env, role));
  return { db: drizzle(pool, { schema }), pool };
}

/** createDb for scripts: fails fast with a clear message when the database cannot be reached. */
export async function connectDb(url = DATABASE_URL) {
  const conn = createDb(url);
  try {
    await checkDatabaseConnection(conn.pool, url);
  } catch (e) {
    await conn.pool.end();
    throw e;
  }
  return conn;
}

export type Db = ReturnType<typeof createDb>["db"];
