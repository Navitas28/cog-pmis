import type { ConstructorOptions } from "pg-boss";
import { directDatabaseUrl, poolConfig } from "../db/client";

/** The Postgres schema pg-boss keeps its tables in. `npm run db:migrate` creates and upgrades it (ADR 0020). */
export const JOBS_SCHEMA = "pgboss";

export interface JobsConfig {
  /** False when JOBS_WORKERS=false: this process sends jobs but runs none (for example an extra web-only instance). */
  workers: boolean;
  /** How often an idle worker looks for new jobs, in seconds (JOBS_POLL_SECONDS, default 2). */
  pollingIntervalSeconds: number;
}

export function jobsConfigFromEnv(env: NodeJS.ProcessEnv): JobsConfig {
  const workers = (env.JOBS_WORKERS ?? "").trim().toLowerCase();
  if (workers !== "" && workers !== "true" && workers !== "false") {
    throw new Error(`JOBS_WORKERS must be true or false, not "${env.JOBS_WORKERS}"`);
  }
  const poll = (env.JOBS_POLL_SECONDS ?? "").trim();
  const pollingIntervalSeconds = poll === "" ? 2 : Number(poll);
  if (!Number.isFinite(pollingIntervalSeconds) || pollingIntervalSeconds < 0.5) {
    throw new Error(`JOBS_POLL_SECONDS must be a number of seconds, at least 0.5, not "${env.JOBS_POLL_SECONDS}"`);
  }
  return { workers: workers !== "false", pollingIntervalSeconds };
}

/**
 * Connection settings for pg-boss: the direct connection (ADR 0024) with the same TLS verification
 * (docs/backlog-shortcuts.md A1), on a small pool of its own (JOBS_POOL_MAX, default 3). `migrate` is true only for
 * `npm run db:migrate`; the running API never changes the schema.
 */
export function bossOptions(migrate: boolean, url = directDatabaseUrl()): ConstructorOptions {
  const pool = poolConfig(url, process.env, "direct");
  return {
    connectionString: pool.connectionString,
    ssl: pool.ssl,
    max: pool.max,
    connectionTimeoutMillis: pool.connectionTimeoutMillis,
    schema: JOBS_SCHEMA,
    application_name: pool.application_name,
    migrate,
    createSchema: migrate,
  };
}
