import { type ArgumentsHost, Catch, Logger } from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import type { Response } from "express";

/** Seconds a client is told to wait before trying again. */
export const DATABASE_RETRY_AFTER_SECONDS = 5;

/** Postgres SQLSTATEs for a server that takes no more connections now: too_many_connections, cannot_connect_now. */
const BUSY_SQLSTATES = new Set(["53300", "57P03"]);
/**
 * Messages without a code: Supavisor's client limits ("(EMAXCONNSESSION) max clients reached in session mode"), and
 * node-postgres giving up waiting for a free connection in the pool or for a new one to open.
 */
const BUSY_MESSAGES = /\(EMAXCONN\w*\)|max clients reached|timeout exceeded when trying to connect|Connection terminated due to connection timeout/i;

/**
 * Whether an error means the database had no connection for us, as opposed to a query that failed. Network errors
 * (ECONNREFUSED and the like) are left out: object storage raises them too, and an unreachable database is an outage,
 * not a busy moment to retry. Looks through `cause`, since Drizzle wraps driver errors.
 */
export function isDatabaseUnavailable(error: unknown): boolean {
  for (let e = error, depth = 0; e && typeof e === "object" && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && BUSY_SQLSTATES.has(code)) return true;
    const message = (e as { message?: unknown }).message;
    if (typeof message === "string" && BUSY_MESSAGES.test(message)) return true;
  }
  return false;
}

/**
 * Answers 503 with Retry-After when the database has no connection for a request (ADR 0024): the pool or the pooler is
 * full, or the server takes no more connections. The request did nothing, so the client may try it again. Everything else
 * goes to Nest's default handling.
 */
@Catch()
export class DatabaseUnavailableFilter extends BaseExceptionFilter {
  private readonly log = new Logger("Database");

  override catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== "http" || !isDatabaseUnavailable(exception)) return super.catch(exception, host);
    this.log.warn(`No database connection for a request: ${(exception as Error).message}`);
    const res = host.switchToHttp().getResponse<Response>();
    res
      .status(503)
      .setHeader("Retry-After", String(DATABASE_RETRY_AFTER_SECONDS))
      .json({ statusCode: 503, message: "The database is busy. Try again in a few seconds.", reason: "database_unavailable" });
  }
}
