import { HttpException, HttpStatus } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../common/db.module";
import { loginFailures } from "../db/schema";

/** A transaction or the database: what the limit helpers need. */
type Tx = Pick<Db, "select" | "insert" | "delete" | "execute">;

export type FailureMethod = "otp" | "password";

/** A failed step, as an HTTP error with a reason the login screen can act on. */
export function loginError(status: number, reason: string, message: string, extra: Record<string, unknown> = {}) {
  return new HttpException({ statusCode: status, reason, message, ...extra }, status);
}

/** 429 with how long to wait; `{wait}` in the message becomes "40 seconds" or "12 minutes". */
export function tooMany(message: string, retryAfterMs: number, reason = "rate_limited") {
  const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return loginError(HttpStatus.TOO_MANY_REQUESTS, reason, message.replace("{wait}", waitText(retryAfterSeconds)), { retryAfterSeconds });
}

function waitText(seconds: number) {
  if (seconds < 90) return `${seconds} seconds`;
  if (seconds < 90 * 60) return `${Math.ceil(seconds / 60)} minutes`;
  return `${Math.ceil(seconds / 3600)} hours`;
}

/** Serialises steps on the same key inside a transaction, so concurrent requests cannot pass a limit together. */
export async function lockKey(tx: Pick<Db, "execute">, key: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}

/** The database clock, which also stamps the rows the limits count. */
export async function dbNow(tx: Pick<Db, "execute">) {
  return new Date((await tx.execute(sql`select now() as now`)).rows[0]!.now as Date | string).getTime();
}

/**
 * Failed sign-ins for a phone, an email or a client address within the last `windowSeconds`.
 * `retryAfterMs` is set when there are `limit` or more: the time until enough of them leave the window for the
 * count to drop below the limit again.
 */
export async function failures(
  tx: Tx,
  method: FailureMethod,
  by: "subject" | "ip",
  value: string,
  limit: number,
  windowSeconds: number,
): Promise<{ count: number; retryAfterMs: number | null }> {
  const column = by === "subject" ? loginFailures.subject : loginFailures.ip;
  const rows = await tx
    .select({ at: loginFailures.createdAt })
    .from(loginFailures)
    .where(and(eq(loginFailures.method, method), eq(column, value), sql`${loginFailures.createdAt} > now() - make_interval(secs => ${windowSeconds})`))
    .orderBy(sql`${loginFailures.createdAt} desc`)
    .limit(limit);
  if (rows.length < limit) return { count: rows.length, retryAfterMs: null };
  const now = await dbNow(tx);
  // The limit-th most recent failure leaves the window first among those that keep the count at the limit.
  return { count: rows.length, retryAfterMs: Math.max(1000, rows[limit - 1]!.at.getTime() + windowSeconds * 1000 - now) };
}

/** Records one failed sign-in, and deletes failures older than any window. */
export async function recordFailure(tx: Tx, method: FailureMethod, subject: string, ip: string) {
  await tx.delete(loginFailures).where(sql`${loginFailures.createdAt} < now() - interval '1 day'`);
  await tx.insert(loginFailures).values({ method, subject, ip });
}
