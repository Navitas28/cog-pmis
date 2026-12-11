import { migrate } from "drizzle-orm/node-postgres/migrator";
import path from "node:path";
import { Pool } from "pg";
import { checkDatabaseConnection, createDb, DATABASE_URL, isLocalDatabase, poolConfig } from "./client";

async function prepare() {
  const pool = new Pool(poolConfig());
  await checkDatabaseConnection(pool);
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

async function main() {
  await prepare();
  const { db, pool } = createDb();
  await migrate(db, { migrationsFolder: path.join(__dirname, "../../drizzle") });
  await pool.query(ENABLE_RLS);
  await pool.end();
  console.log(`Migrations applied to ${isLocalDatabase() ? "local database" : new URL(DATABASE_URL).host}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
