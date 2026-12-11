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
export const isLocalDatabase = (url = DATABASE_URL) => /@(localhost|127\.0\.0\.1)[:/]/.test(url);

export function poolConfig(url = DATABASE_URL): PoolConfig {
  return {
    connectionString: url,
    max: 10,
    // Remote databases (Supabase) require TLS. The certificate is not verified yet; see docs/shortcuts.md.
    ssl: isLocalDatabase(url) ? undefined : { rejectUnauthorized: false },
  };
}

export function createDb(url = DATABASE_URL) {
  const pool = new Pool(poolConfig(url));
  return { db: drizzle(pool, { schema }), pool };
}

export type Db = ReturnType<typeof createDb>["db"];
