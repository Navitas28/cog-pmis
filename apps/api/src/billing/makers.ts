import { type SQL, sql } from "drizzle-orm";
import type { Tx } from "../approvals/approval-registry";
import type { Db } from "../common/db.module";
import { measurements, runningBills } from "../db/schema";

/**
 * The makers of measurements or running bills (ADR 0011): whoever created each record, and everyone the audit log shows
 * changing its figures, so nobody approves a quantity they typed. `edit` names the audit entries that change figures.
 */
export async function makersOf(
  db: Db | Tx,
  tenantId: string,
  recordIds: string[],
  record: { table: typeof measurements | typeof runningBills; entityType: string; edit: SQL },
): Promise<Map<string, string[]>> {
  if (!recordIds.length) return new Map();
  const ids = sql.join(recordIds.map((id) => sql`${id}`), sql`, `);
  const res = await db.execute(sql`
    select id, created_by as by from ${record.table} where tenant_id = ${tenantId} and id in (${ids}) and created_by is not null
    union
    select entity_id, actor_id from audit_log
    where tenant_id = ${tenantId} and entity_type = ${record.entityType} and entity_id in (${ids}) and actor_id is not null and ${record.edit}
  `);
  const makers = new Map<string, string[]>();
  for (const r of res.rows as { id: string; by: string }[]) makers.set(r.id, [...(makers.get(r.id) ?? []), r.by]);
  return makers;
}
