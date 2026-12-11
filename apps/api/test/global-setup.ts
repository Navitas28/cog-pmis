import { execSync } from "node:child_process";
import { Client } from "pg";

/** Creates a fresh pmis_test database, migrates and seeds it once per test run. */
export default async function setup() {
  const admin = new Client({ connectionString: "postgres://pmis:pmis@localhost:5440/pmis" });
  await admin.connect();
  await admin.query("drop database if exists pmis_test with (force)");
  await admin.query("create database pmis_test");
  await admin.end();
  const env = { ...process.env, DATABASE_URL: "postgres://pmis:pmis@localhost:5440/pmis_test" };
  execSync("npx tsx src/db/migrate.ts && npx tsx src/db/seed/index.ts", { cwd: `${__dirname}/..`, env, stdio: "pipe" });
}
