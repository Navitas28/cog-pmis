/**
 * Prepares the dedicated end-to-end stack (docs/backlog-shortcuts.md A2): a fresh database on the local Postgres,
 * migrated and seeded, and an empty bucket on the local S3 server. Playwright runs this before it starts the API
 * (playwright.config.ts), with DATABASE_URL and S3_* set for the end-to-end stack.
 */
import { CreateBucketCommand, DeleteObjectsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { execSync } from "node:child_process";
import path from "node:path";
import { Client } from "pg";
import { client as s3Client, storageConfig } from "../src/storage/storage.service";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Throws unless the database and storage are local and named for end-to-end tests, because this wipes both.
 * The S3 endpoint must be set: without it the SDK talks to AWS.
 */
export function assertEndToEndTargets(env: NodeJS.ProcessEnv) {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set for the end-to-end stack");
  const db = new URL(env.DATABASE_URL);
  const name = db.pathname.slice(1);
  if (!LOCAL_HOSTS.has(db.hostname) || !name.endsWith("_e2e")) {
    throw new Error(`Refusing to wipe database ${db.host}/${name}: the end-to-end stack only uses a local database named *_e2e`);
  }
  if (!env.S3_ENDPOINT || !LOCAL_HOSTS.has(new URL(env.S3_ENDPOINT).hostname)) {
    throw new Error(`Refusing to empty storage at ${env.S3_ENDPOINT || "AWS S3"}: the end-to-end stack only uses the local S3 server`);
  }
  if (!env.S3_BUCKET?.endsWith("-e2e")) {
    throw new Error(`Refusing to empty bucket ${env.S3_BUCKET ?? "(not set)"}: the end-to-end stack only uses a bucket named *-e2e`);
  }
  return { databaseUrl: db, database: name, bucket: env.S3_BUCKET };
}

async function freshDatabase(url: URL, name: string) {
  // Connect to the server's maintenance database to drop and create the end-to-end one.
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    await client.query(`drop database if exists "${name}" with (force)`);
    await client.query(`create database "${name}"`);
  } finally {
    await client.end();
  }
}

/** Creates the bucket if missing and deletes everything in it. Uses the same storage settings as the API. */
async function emptyBucket() {
  const config = storageConfig();
  const bucket = config.bucket;
  const s3 = s3Client(config, config.endpoint);
  try {
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  } catch (e) {
    const name = (e as { name?: string }).name;
    if (name !== "BucketAlreadyOwnedByYou" && name !== "BucketAlreadyExists") throw e;
  }
  let removed = 0;
  for (;;) {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
    const keys = (page.Contents ?? []).map((c) => c.Key).filter((k): k is string => Boolean(k));
    if (!keys.length) break;
    const r = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }));
    if (r.Errors?.length) throw new Error(`Storage refused to delete ${r.Errors.length} object(s) from ${bucket}`);
    removed += keys.length;
  }
  return removed;
}

async function main() {
  const t = assertEndToEndTargets(process.env);
  await freshDatabase(t.databaseUrl, t.database);
  const removed = await emptyBucket();
  execSync("npm run db:migrate && npm run db:seed", { cwd: path.join(__dirname, ".."), env: process.env, stdio: "inherit" });
  console.log(`End-to-end stack ready: database ${t.database} migrated and seeded, bucket ${t.bucket} emptied (${removed} object(s) removed)`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
