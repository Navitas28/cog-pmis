/**
 * Deletes projects created by end-to-end tests and import checks (codes E2E-, E2R-, E2T-, REAL-), their stored
 * files, and the API keys those tests create (named "Photon E2E-...").
 */
import { projectPrefix } from "../storage/keys";
import { StorageService } from "../storage/storage.service";
import { createDb, databaseLabel } from "./client";

async function main() {
  const { pool } = createDb();
  const r = await pool.query<{ id: string; tenant_id: string }>(`delete from projects where code ~ '^(REAL|E2[A-Z])-' returning id, tenant_id`);
  const storage = new StorageService();
  let files = 0;
  for (const p of r.rows) files += await storage.deletePrefix(projectPrefix(p.tenant_id, p.id));
  const k = await pool.query(`delete from api_keys where name ~ '^Photon E2[A-Z]-' returning id`);
  await pool.end();
  console.log(`Removed ${r.rowCount} test project(s) with ${files} stored file(s) and ${k.rowCount} test API key(s) from ${databaseLabel()}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
