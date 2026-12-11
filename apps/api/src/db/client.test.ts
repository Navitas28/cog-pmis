import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { poolConfig } from "./client";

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
