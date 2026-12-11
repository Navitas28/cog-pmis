/** Deletes projects created by end-to-end tests and import checks (codes E2E-, E2R-, E2T-, REAL-). */
import { createDb, databaseLabel } from "./client";

async function main() {
  const { pool } = createDb();
  const r = await pool.query(`delete from projects where code ~ '^(REAL|E2[A-Z])-' returning code`);
  await pool.end();
  console.log(`Removed ${r.rowCount} test project(s) from ${databaseLabel()}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
