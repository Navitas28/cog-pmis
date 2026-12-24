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
  // A commit does not wait for its WAL to reach the disk. Postgres is shared by every checkout's test run, so under
  // load each of the thousands of small commits a run makes would otherwise queue behind other runs' disk writes.
  // A crash may lose the last commits of a throwaway database, never its consistency.
  await admin.query(`alter database "${name}" set synchronous_commit = off`);
  await admin.end();
  // The seed writes design files to storage: into the bucket the tests read (vitest.config.mts), not the development one.
  // All of the storage settings, not only the endpoint: a repo-root .env with keys for another bucket would otherwise
  // reach the seed, the local server would refuse them, and the seed would skip the design files.
  const env = {
    ...process.env,
    DATABASE_URL: `postgres://pmis:pmis@localhost:5440/${name}`,
    S3_ENDPOINT: "http://localhost:9010",
    S3_PUBLIC_ENDPOINT: "",
    S3_REGION: "us-east-1",
    S3_BUCKET: "pmis-files-test",
    S3_ACCESS_KEY_ID: "pmis-dev-access",
    S3_SECRET_ACCESS_KEY: "pmis-dev-secret-not-for-production",
    S3_FORCE_PATH_STYLE: "true",
  };
  execSync("npx tsx src/db/migrate.ts && npx tsx src/db/seed/index.ts", { cwd: `${__dirname}/..`, env, stdio: "pipe" });
}
