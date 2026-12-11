/**
 * Deletes projects created by end-to-end tests and import checks (codes E2E-, E2R-, E2T-, REAL-),
 * and the API keys those tests create (named "Photon E2E-...").
 */
import { createDb, databaseLabel } from "./client";

async function main() {
  const { pool } = createDb();
  const r = await pool.query(`delete from projects where code ~ '^(REAL|E2[A-Z])-' returning code`);
  const k = await pool.query(`delete from api_keys where name ~ '^Photon E2[A-Z]-' returning id`);
  await pool.end();
  console.log(`Removed ${r.rowCount} test project(s) and ${k.rowCount} test API key(s) from ${databaseLabel()}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
