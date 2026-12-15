/**
 * Deletes a company and everything it owns: its projects and all their data, its people, its background jobs and its
 * files in object storage. There is no way back.
 *
 *   npm run tenant:delete -- --code cognecto
 *
 * Shows what the company holds and asks for its code to be typed again before deleting. --yes skips the question, for
 * scripts that have checked the code themselves. Runs against the same database and bucket as the API (repo-root
 * .env, else local).
 */
import { createInterface } from "node:readline/promises";
import { connectDb, databaseLabel, isLocalDatabase } from "./client";
import { deleteTenant, tenantDeleteInput, tenantSummary } from "./offboarding";
import { StorageService } from "../storage/storage.service";

async function confirm(code: string): Promise<boolean> {
  if (!process.stdin.isTTY) throw new Error("Not deleting: there is no terminal to confirm on. Run it in a terminal, or add --yes.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(`Type the company code (${code}) to delete it, anything else to stop: `)).trim().toLowerCase() === code;
  } finally {
    rl.close();
  }
}

async function main() {
  const args = tenantDeleteInput(process.argv.slice(2));
  const { db, pool } = await connectDb();
  try {
    const storage = new StorageService();
    const t = await tenantSummary(db, args.code);
    const where = isLocalDatabase() ? "the local database" : databaseLabel();
    const kind = t.test ? "test company" : t.demo ? "demo company" : "company";
    console.log(`About to delete ${kind} "${t.name}" (${t.code}) from ${where} and bucket ${storage.config.bucket}:`);
    console.log(`  ${t.projects} project(s), ${t.people} person(s), ${t.files} file(s), and every other record of the company.`);
    console.log("This cannot be undone.");
    if (!args.yes && !(await confirm(t.code))) {
      console.log("Stopped. Nothing was deleted.");
      process.exitCode = 1;
      return;
    }
    const done = await deleteTenant(db, args.code, storage);
    const total = Object.values(done.rows).reduce((a, b) => a + b, 0);
    console.log(`Deleted "${t.name}" (${t.code}): ${total} row(s) in ${Object.keys(done.rows).length} table(s), ${done.jobs} background job(s), ${done.files} stored object(s).`);
    for (const [table, n] of Object.entries(done.rows).sort(([a], [b]) => a.localeCompare(b))) console.log(`  ${table}: ${n}`);
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
