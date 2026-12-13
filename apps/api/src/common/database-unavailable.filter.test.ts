import { describe, expect, it } from "vitest";
import { isDatabaseUnavailable } from "./database-unavailable.filter";

describe("isDatabaseUnavailable (ADR 0024)", () => {
  const supavisor = Object.assign(new Error("(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15"), { code: "XX000" });

  it("recognises a full pooler, a full pool and a server that takes no more connections", () => {
    expect(isDatabaseUnavailable(supavisor)).toBe(true);
    expect(isDatabaseUnavailable(new Error("timeout exceeded when trying to connect"))).toBe(true);
    expect(isDatabaseUnavailable(new Error("Connection terminated due to connection timeout"))).toBe(true);
    expect(isDatabaseUnavailable(Object.assign(new Error("sorry, too many clients already"), { code: "53300" }))).toBe(true);
    expect(isDatabaseUnavailable(Object.assign(new Error("the database system is starting up"), { code: "57P03" }))).toBe(true);
  });

  it("looks through causes, since Drizzle wraps driver errors", () => {
    expect(isDatabaseUnavailable(new Error("Failed query: select 1", { cause: supavisor }))).toBe(true);
  });

  it("leaves failed queries and network errors alone", () => {
    expect(isDatabaseUnavailable(Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" }))).toBe(false);
    expect(isDatabaseUnavailable(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9010"), { code: "ECONNREFUSED" }))).toBe(false);
    expect(isDatabaseUnavailable("text")).toBe(false);
    expect(isDatabaseUnavailable(null)).toBe(false);
  });
});
