import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { directDatabaseUrl, isTransactionPooler, newPool, poolConfig } from "./client";

const fixtures = path.join(__dirname, "../../test/fixtures/tls");
const supabaseRoot = fs.readFileSync(path.join(__dirname, "../../certs/supabase-root-2021.crt"), "utf8");
const SUPABASE = "postgres://u:p@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres";

describe("database TLS", () => {
  it("uses no TLS for the local database", () => {
    expect(poolConfig("postgres://pmis:pmis@localhost:5440/pmis", {}).ssl).toBeUndefined();
    expect(poolConfig("postgres://localhost/pmis", {}).ssl).toBeUndefined();
    expect(poolConfig("postgres://pmis:pmis@127.0.0.1:5440/pmis", {}).ssl).toBeUndefined();
  });

  it("verifies Supabase against the pinned Supabase root CA", () => {
    const ssl = poolConfig(SUPABASE, {}).ssl;
    expect(ssl).toEqual({ rejectUnauthorized: true, ca: supabaseRoot });
    expect(supabaseRoot).toContain("BEGIN CERTIFICATE");
  });

  it("verifies against the CA file named by DATABASE_CA_CERT", () => {
    const caFile = path.join(fixtures, "test-ca.crt");
    const ssl = poolConfig(SUPABASE, { DATABASE_CA_CERT: caFile }).ssl;
    expect(ssl).toEqual({ rejectUnauthorized: true, ca: fs.readFileSync(caFile, "utf8") });
  });

  it("verifies other remote databases against the system trust store", () => {
    expect(poolConfig("postgres://u:p@db.example.com:5432/app", {}).ssl).toEqual({ rejectUnauthorized: true });
  });

  it("rejects a CA file that does not exist", () => {
    expect(() => poolConfig(SUPABASE, { DATABASE_CA_CERT: "/nope/ca.crt" })).toThrow(
      /DATABASE_CA_CERT.*\/nope\/ca\.crt/,
    );
  });

  it("rejects a relative DATABASE_CA_CERT, which would depend on the directory a script runs from", () => {
    expect(() => poolConfig(SUPABASE, { DATABASE_CA_CERT: "certs/ca.crt" })).toThrow(/absolute path: certs\/ca\.crt/);
  });

  it("rejects TLS parameters in the URL, which would override the verified settings", () => {
    expect(() => poolConfig(`${SUPABASE}?sslmode=require`, {})).toThrow("Remove sslmode from DATABASE_URL");
  });
});

describe("connection pools (ADR 0024)", () => {
  const TRANSACTION = "postgres://u:p@aws-0-ap-northeast-2.pooler.supabase.com:6543/postgres";
  const DIRECT = "postgres://u:p@db.abcdefgh.supabase.co:5432/postgres";

  it("bounds the wait for a connection, closes idle ones and names the pool", () => {
    expect(poolConfig("postgres://localhost/pmis", {})).toMatchObject({
      max: 10,
      application_name: "pmis-api",
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 15_000,
      keepAlive: true,
      query_timeout: 60_000,
    });
    expect(poolConfig("postgres://localhost/pmis", {}, "direct")).toMatchObject({ max: 3, application_name: "pmis-jobs" });
  });

  it("takes pool sizes from DATABASE_POOL_MAX and JOBS_POOL_MAX, and refuses anything but a whole number", () => {
    expect(poolConfig("postgres://localhost/pmis", { DATABASE_POOL_MAX: "5" }).max).toBe(5);
    expect(poolConfig("postgres://localhost/pmis", { JOBS_POOL_MAX: "2" }, "direct").max).toBe(2);
    expect(() => poolConfig("postgres://localhost/pmis", { DATABASE_POOL_MAX: "lots" })).toThrow('DATABASE_POOL_MAX must be a whole number of connections, at least 1, not "lots"');
    expect(() => poolConfig("postgres://localhost/pmis", { JOBS_POOL_MAX: "0" }, "direct")).toThrow(/JOBS_POOL_MAX/);
  });

  it("knows Supabase's transaction pooler by its port", () => {
    expect(isTransactionPooler(TRANSACTION)).toBe(true);
    expect(isTransactionPooler(SUPABASE)).toBe(false);
    expect(isTransactionPooler(DIRECT)).toBe(false);
    expect(isTransactionPooler("postgres://localhost:6543/pmis")).toBe(false);
  });

  it("runs jobs and migrations on DIRECT_DATABASE_URL, else on DATABASE_URL, but never on a transaction pooler", () => {
    expect(directDatabaseUrl({ DIRECT_DATABASE_URL: DIRECT }, TRANSACTION)).toBe(DIRECT);
    expect(directDatabaseUrl({}, SUPABASE)).toBe(SUPABASE);
    expect(directDatabaseUrl({}, "postgres://localhost/pmis")).toBe("postgres://localhost/pmis");
    expect(() => directDatabaseUrl({}, TRANSACTION)).toThrow(/Set DIRECT_DATABASE_URL/);
  });
});

describe("lost connections", () => {
  it("logs a connection lost while it is checked out instead of crashing the process", async () => {
    const pool = newPool({ connectionString: "postgres://pmis:pmis@localhost:1/none", application_name: "test" });
    // A client between two queries of a transaction: node-postgres emits "error" on it, with no listener of the pool.
    const client = new EventEmitter();
    pool.emit("connect", client);
    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void logged.push(args.join(" "));
    try {
      expect(() => client.emit("error", new Error("Connection terminated unexpectedly"))).not.toThrow();
    } finally {
      console.error = original;
      await pool.end();
    }
    expect(logged).toEqual(["Database connection lost (test): Connection terminated unexpectedly"]);
  });

  it("does not throw when the pool repeats an idle client's error", async () => {
    const pool = newPool({ connectionString: "postgres://pmis:pmis@localhost:1/none", application_name: "test" });
    try {
      expect(() => pool.emit("error", new Error("Connection terminated unexpectedly"), {})).not.toThrow();
    } finally {
      await pool.end();
    }
  });
});
