import { describe, expect, it } from "vitest";
import { assertEndToEndTargets } from "./e2e-stack";

const ok = {
  DATABASE_URL: "postgres://pmis:pmis@localhost:5440/pmis_e2e",
  S3_ENDPOINT: "http://localhost:9010",
  S3_BUCKET: "pmis-files-e2e",
};

describe("end-to-end stack targets", () => {
  it("accepts the local end-to-end database and bucket", () => {
    expect(assertEndToEndTargets(ok)).toMatchObject({ database: "pmis_e2e", bucket: "pmis-files-e2e" });
  });

  it("refuses a remote database", () => {
    expect(() => assertEndToEndTargets({ ...ok, DATABASE_URL: "postgres://u:p@db.abc.supabase.co:5432/pmis_e2e" })).toThrow(/Refusing to wipe database/);
  });

  it("refuses the app database", () => {
    expect(() => assertEndToEndTargets({ ...ok, DATABASE_URL: "postgres://pmis:pmis@localhost:5440/pmis" })).toThrow(/Refusing to wipe database/);
  });

  it("refuses storage without a local endpoint", () => {
    expect(() => assertEndToEndTargets({ ...ok, S3_ENDPOINT: undefined })).toThrow(/AWS S3/);
    expect(() => assertEndToEndTargets({ ...ok, S3_ENDPOINT: "https://abc.r2.cloudflarestorage.com" })).toThrow(/Refusing to empty storage/);
  });

  it("refuses a bucket not named for end-to-end tests", () => {
    expect(() => assertEndToEndTargets({ ...ok, S3_BUCKET: "cog-pmis" })).toThrow(/Refusing to empty bucket cog-pmis/);
  });
});
