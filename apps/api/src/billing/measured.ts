/**
 * Measured quantity from the measurement book (domain model 12.1, 13): only approved measurements count, by the day
 * they were measured. Used by bills, the item position view and period snapshots (backlog C7).
 */
import { decimal } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../common/db.module";
import type { Tx } from "../approvals/approval-registry";
import type { MeasuredWork } from "./bill-math";

type Conn = Db | Tx;

/** Approved measured quantity per allocation of a project, for measurements dated on or before `asOf` (YYYY-MM-DD). */
export async function measuredQuantities(db: Conn, tenantId: string, projectId: string, asOf: string): Promise<Map<string, string>> {
  const res = await db.execute(sql`
    select allocation_id, sum(quantity)::text as q from measurements
    where tenant_id = ${tenantId} and project_id = ${projectId} and status = 'approved' and measured_on <= ${asOf}
    group by allocation_id
  `);
  return new Map((res.rows as { allocation_id: string; q: string }[]).map((r) => [r.allocation_id, decimal.norm(r.q)]));
}

/** Approved measurements per allocation dated on or before `asOf`, in date order, for valuing bill lines. */
export async function measuredWork(db: Conn, tenantId: string, projectId: string, asOf: string): Promise<Map<string, MeasuredWork[]>> {
  const res = await db.execute(sql`
    select allocation_id, measured_on::text as date, quantity::text as quantity from measurements
    where tenant_id = ${tenantId} and project_id = ${projectId} and status = 'approved' and measured_on <= ${asOf}
    order by measured_on, number
  `);
  const out = new Map<string, MeasuredWork[]>();
  for (const r of res.rows as { allocation_id: string; date: string; quantity: string }[]) {
    out.set(r.allocation_id, [...(out.get(r.allocation_id) ?? []), { date: r.date, quantity: decimal.norm(r.quantity) }]);
  }
  return out;
}
