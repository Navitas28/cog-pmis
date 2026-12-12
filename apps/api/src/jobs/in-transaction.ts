import { type SQL, sql } from "drizzle-orm";
import type { ConnectionOptions } from "pg-boss";
import type { Db } from "../common/db.module";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Send options that queue a job inside a database transaction: `jobs.send(queue, payload, inTransaction(tx))`.
 * The job is stored by the transaction's own connection, so it exists only if the transaction commits, and no worker
 * can pick it up before the rows it refers to are visible (ADR 0022).
 */
export function inTransaction(tx: Tx): ConnectionOptions {
  return {
    db: {
      async executeSql(text: string, values: unknown[] = []) {
        // pg-boss writes numbered parameters ($1, $2 ...); drizzle numbers its own, so each becomes a drizzle parameter.
        const parts = text.split(/\$(\d+)/);
        const chunks: SQL[] = parts.map((part, i) => (i % 2 === 0 ? sql.raw(part) : sql`${sql.param(values[Number(part) - 1])}`));
        const res = await tx.execute(sql.join(chunks));
        return { rows: res.rows };
      },
    },
  };
}
