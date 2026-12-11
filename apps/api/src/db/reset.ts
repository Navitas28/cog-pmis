import { connectDb, DATABASE_URL, isLocalDatabase } from "./client";

async function main() {
  if (!isLocalDatabase() && process.env.CONFIRM_RESET !== new URL(DATABASE_URL).host) {
    throw new Error(`Refusing to wipe remote database ${new URL(DATABASE_URL).host}. To really do it, set CONFIRM_RESET=${new URL(DATABASE_URL).host}`);
  }
  const { pool } = await connectDb();
  await pool.query(`
    drop schema if exists drizzle cascade;
    do $$
    declare t record;
    begin
      for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'spatial_ref_sys' loop
        execute format('drop table if exists public.%I cascade', t.tablename);
      end loop;
      -- Functions our migrations create (trigger functions), but none that belong to an extension.
      for t in
        select p.oid::regprocedure as fn from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      loop
        execute format('drop function if exists %s cascade', t.fn);
      end loop;
    end $$;
  `);
  await pool.end();
  console.log(`Database reset: ${isLocalDatabase() ? "local" : new URL(DATABASE_URL).host}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
