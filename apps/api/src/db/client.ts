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
export function poolConfig(url = DATABASE_URL, env: NodeJS.ProcessEnv = process.env): PoolConfig {
  const config: PoolConfig = { connectionString: url, max: 10 };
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

export function createDb(url = DATABASE_URL) {
  const pool = new Pool(poolConfig(url));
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
