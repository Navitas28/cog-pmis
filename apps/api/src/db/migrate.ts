import { migrate } from "drizzle-orm/node-postgres/migrator";
import path from "node:path";
import type { Pool } from "pg";
import { PgBoss } from "pg-boss";
import { bossOptions, JOBS_SCHEMA } from "../jobs/jobs-config";
import { checkDatabaseConnection, createDb, directDatabaseUrl, isLocalDatabase, newPool, poolConfig } from "./client";

/** Migrations run on the direct connection, one session for their DDL (ADR 0024). */
const MIGRATION_URL = directDatabaseUrl();

async function prepare() {
  const pool = newPool(poolConfig(MIGRATION_URL, process.env, "direct"));
  await checkDatabaseConnection(pool, MIGRATION_URL);
  // Supabase keeps extensions in the "extensions" schema. Create them there and put that schema on the search path
  // so extension types (ltree, geometry) work without a prefix. Supabase already has this path by default.
  await pool.query(`
    create schema if not exists extensions;
    create extension if not exists postgis with schema extensions;
    create extension if not exists ltree with schema extensions;
  `);
  const { rows } = await pool.query("select current_database() as db");
  await pool.query(`alter database "${rows[0].db}" set search_path to "$user", public, extensions`);
  await pool.end();
}

/**
 * Supabase publishes the public schema through its Data API with a public key. Row-level security with no policies
 * blocks that path completely. Our API connects as the table owner, which bypasses RLS.
 * Runs after every migration so new tables are covered automatically.
 */
const ENABLE_RLS = `
  do $$
  declare t record;
  begin
    for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'spatial_ref_sys' loop
      execute format('alter table public.%I enable row level security', t.tablename);
    end loop;
  end $$;
`;

/**
 * Installs or upgrades pg-boss's own schema (ADR 0020), so the running API only reads and writes jobs.
 * The schema is not in Supabase's exposed schemas, and no role but its owner may use it, so the Data API and the
 * public key cannot reach it even if someone exposes it later. Our API connects as the owner.
 */
async function installJobs(pool: Pool) {
  const boss = new PgBoss({ ...bossOptions(true), supervise: false, schedule: false, registerInstance: false });
  boss.on("error", (e) => console.error(`pg-boss: ${e.message}`));
  await boss.start();
  await boss.stop({ graceful: false });
  await pool.query(`
    revoke all on schema ${JOBS_SCHEMA} from public;
    revoke all on all tables in schema ${JOBS_SCHEMA} from public;
    revoke all on all sequences in schema ${JOBS_SCHEMA} from public;
    revoke all on all functions in schema ${JOBS_SCHEMA} from public;
    do $$
    declare r text;
    begin
      foreach r in array array['anon', 'authenticated', 'service_role'] loop
        if exists (select 1 from pg_roles where rolname = r) then
          execute format('revoke all on schema ${JOBS_SCHEMA} from %I', r);
          execute format('revoke all on all tables in schema ${JOBS_SCHEMA} from %I', r);
          execute format('revoke all on all sequences in schema ${JOBS_SCHEMA} from %I', r);
          execute format('revoke all on all functions in schema ${JOBS_SCHEMA} from %I', r);
        end if;
      end loop;
    end $$;
  `);
}

async function main() {
  await prepare();
  const { db, pool } = createDb(MIGRATION_URL, "direct");
  await migrate(db, { migrationsFolder: path.join(__dirname, "../../drizzle") });
  await pool.query(ENABLE_RLS);
  await installJobs(pool);
  await pool.end();
  console.log(`Migrations applied to ${isLocalDatabase(MIGRATION_URL) ? "local database" : new URL(MIGRATION_URL).host}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
