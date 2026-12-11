import { createDb, DATABASE_URL } from "./client";

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(DATABASE_URL)) throw new Error("Refusing to reset a non-local database");
  const { pool } = createDb();
  await pool.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await pool.end();
  console.log("Local database reset");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
