import { execSync } from "node:child_process";
import { Client } from "pg";
import { testDatabaseName } from "./test-database.mts";

/**
 * Creates a fresh test database, migrates and seeds it once per test run.
 * The name is pmis_test unless TEST_DATABASE_NAME is set (vitest.config.ts), so parallel checkouts can test side by side.
 */
export default async function setup() {
  const name = testDatabaseName();
  const admin = new Client({ connectionString: "postgres://pmis:pmis@localhost:5440/pmis" });
  await admin.connect();
  await admin.query(`drop database if exists "${name}" with (force)`);
  await admin.query(`create database "${name}"`);
  await admin.end();
  const env = { ...process.env, DATABASE_URL: `postgres://pmis:pmis@localhost:5440/${name}` };
  execSync("npx tsx src/db/migrate.ts && npx tsx src/db/seed/index.ts", { cwd: `${__dirname}/..`, env, stdio: "pipe" });
}
