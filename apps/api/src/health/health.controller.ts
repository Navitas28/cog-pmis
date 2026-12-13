import { Controller, Get, Inject, Res } from "@nestjs/common";
import type { Response } from "express";
import type { Pool } from "pg";
import { PG_POOL } from "../common/db.module";
import { Public } from "../common/request-context";

export interface HealthView {
  status: "ok" | "unavailable";
  database: {
    ok: boolean;
    /** Round trip of `select 1`, in milliseconds; null when it failed. */
    latencyMs: number | null;
    /** The API's connection pool (ADR 0024): open connections, idle ones, requests waiting for one, and the limit. */
    pool: { total: number; idle: number; waiting: number; max: number };
  };
}

/**
 * Health for load balancers and for whoever is on call (ADR 0024): 200 when the API reaches the database, 503 when it
 * does not. Public, and it names no host or setting, only counts.
 */
@Controller("health")
export class HealthController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  @Public()
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthView> {
    const started = performance.now();
    let ok = true;
    try {
      await this.pool.query("select 1");
    } catch {
      ok = false;
    }
    const latencyMs = ok ? Math.round(performance.now() - started) : null;
    if (!ok) res.status(503);
    const p = this.pool;
    return {
      status: ok ? "ok" : "unavailable",
      database: { ok, latencyMs, pool: { total: p.totalCount, idle: p.idleCount, waiting: p.waitingCount, max: p.options.max ?? 10 } },
    };
  }
}
