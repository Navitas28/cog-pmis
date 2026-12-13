import { type INestApplication } from "@nestjs/common";
import { Client, type Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PG_POOL } from "../src/common/db.module";
import { createTestApp, loginAs } from "./helpers";

/** ADR 0024: a health endpoint with the pool's counts, and 503 with Retry-After when the database has no connection. */
describe("database pool", () => {
  let app: INestApplication;
  let pool: Pool;

  beforeAll(async () => {
    app = await createTestApp();
    pool = app.get<Pool>(PG_POOL);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  it("keeps running when the database drops a connection in use between the queries of a transaction (a server restart)", async () => {
    const crashes: unknown[] = [];
    const onCrash = (e: unknown) => crashes.push(e);
    process.on("uncaughtException", onCrash);
    const client = await pool.connect();
    try {
      await client.query("begin");
      const pid = (await client.query("select pg_backend_pid() as pid")).rows[0].pid as number;
      const admin = new Client({ connectionString: process.env.DATABASE_URL });
      await admin.connect();
      await admin.query("select pg_terminate_backend($1)", [pid]);
      await admin.end();
      await new Promise((r) => setTimeout(r, 300));
      expect(crashes).toEqual([]);
      await expect(client.query("select 1")).rejects.toThrow();
    } finally {
      client.release(true);
      process.off("uncaughtException", onCrash);
    }
    // The pool goes on with new connections.
    await request(app.getHttpServer()).get("/api/v1/health").expect(200);
  });

  it("reports health with the pool's counts, without signing in", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/health").expect(200);
    expect(res.body).toMatchObject({ status: "ok", database: { ok: true, pool: { max: 10, waiting: 0 } } });
    expect(res.body.database.latencyMs).toBeGreaterThanOrEqual(0);
    expect(res.body.database.pool.total).toBeGreaterThanOrEqual(1);
  });

  it("answers 503 with Retry-After when the pooler has no connection, and 200 again once it has", async () => {
    const pm = await loginAs(app, "pm@navkar.demo");
    const full = Object.assign(new Error("(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15"), { code: "XX000" });
    const connect = vi.spyOn(pool, "connect").mockRejectedValue(full as never);
    const query = vi.spyOn(pool, "query").mockRejectedValue(full as never);
    const busy = await pm.get("/api/v1/projects").expect(503);
    expect(busy.headers["retry-after"]).toBe("5");
    expect(busy.body).toEqual({ statusCode: 503, message: "The database is busy. Try again in a few seconds.", reason: "database_unavailable" });
    const health = await request(app.getHttpServer()).get("/api/v1/health").expect(503);
    expect(health.body).toMatchObject({ status: "unavailable", database: { ok: false, latencyMs: null } });
    connect.mockRestore();
    query.mockRestore();
    await pm.get("/api/v1/projects").expect(200);
  });

  it("still answers other errors as before", async () => {
    const pm = await loginAs(app, "pm@navkar.demo");
    await pm.get("/api/v1/projects/not-a-project").expect(404);
  });
});
