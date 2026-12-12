import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { JobSecrets, jobsEncryptionKeyFromEnv } from "./job-secrets";

const KEY = randomBytes(32).toString("base64");

describe("secrets carried in job payloads (ADR 0020)", () => {
  const secrets = new JobSecrets(jobsEncryptionKeyFromEnv({ JOBS_ENCRYPTION_KEY: KEY }));

  it("seals a value so the payload holds no trace of it, and opens it for the same job", () => {
    const sealed = secrets.seal("042917", "challenge-1");
    expect(sealed).not.toContain("042917");
    expect(secrets.seal("042917", "challenge-1")).not.toBe(sealed);
    expect(secrets.open(sealed, "challenge-1")).toBe("042917");
  });

  it("refuses a sealed value that was changed, moved to another job or sealed with another key", () => {
    const sealed = secrets.seal("042917", "challenge-1");
    const [version, iv, tag, body] = sealed.split(".");
    const flipped = Buffer.from(body!, "base64url");
    flipped[0]! ^= 1;
    expect(() => secrets.open([version, iv, tag, flipped.toString("base64url")].join("."), "challenge-1")).toThrow(/could not be opened/);
    expect(() => secrets.open(sealed, "challenge-2")).toThrow(/could not be opened/);
    const other = new JobSecrets(jobsEncryptionKeyFromEnv({ JOBS_ENCRYPTION_KEY: randomBytes(32).toString("base64") }));
    expect(() => other.open(sealed, "challenge-1")).toThrow(/could not be opened/);
    expect(() => secrets.open("042917", "challenge-1")).toThrow(/could not be opened/);
  });

  it("needs JOBS_ENCRYPTION_KEY, 32 random bytes in base64, so the API refuses to start without it", () => {
    expect(() => jobsEncryptionKeyFromEnv({})).toThrow(/JOBS_ENCRYPTION_KEY must be set/);
    expect(() => jobsEncryptionKeyFromEnv({ NODE_ENV: "production" })).toThrow(/JOBS_ENCRYPTION_KEY must be set/);
    expect(() => jobsEncryptionKeyFromEnv({ JOBS_ENCRYPTION_KEY: "too-short" })).toThrow(/32 bytes/);
    expect(() => jobsEncryptionKeyFromEnv({ JOBS_ENCRYPTION_KEY: randomBytes(16).toString("base64") })).toThrow(/32 bytes/);
    expect(jobsEncryptionKeyFromEnv({ JOBS_ENCRYPTION_KEY: ` ${KEY} ` })).toHaveLength(32);
    const development = "cG1pcy1kZXYtam9icy1rZXktbm90LWZvci1wcm9kISE=";
    expect(jobsEncryptionKeyFromEnv({ JOBS_ENCRYPTION_KEY: development, NODE_ENV: "test" })).toHaveLength(32);
    expect(() => jobsEncryptionKeyFromEnv({ JOBS_ENCRYPTION_KEY: development, NODE_ENV: "production" })).toThrow(/development key/);
  });
});
