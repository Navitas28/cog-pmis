import { sql } from "drizzle-orm";
import type { DbOrTx } from "../imports/adapter";
import type { BoqScheduleItem } from "./boq-schedule";

/** The project's BOQ as a schedule is built from it (ADR 0050). `lock` holds the items as they are until the transaction ends. */
export async function boqScheduleItems(db: DbOrTx, tenantId: string, projectId: string, lock = false): Promise<BoqScheduleItem[]> {
  const res = await db.execute(sql`
    select i.id, i.parent_id, i.code, i.name, i.is_leaf, i.status,
           exists (select 1 from allocations a where a.boq_item_id = i.id and a.tenant_id = i.tenant_id) as assigned
    from boq_items i where i.tenant_id = ${tenantId} and i.project_id = ${projectId}
    ${lock ? sql`for share of i` : sql``}
  `);
  return (res.rows as Record<string, unknown>[]).map(
    (r): BoqScheduleItem => ({ id: String(r.id), parentId: (r.parent_id as string) ?? null, code: String(r.code), name: String(r.name), isLeaf: Boolean(r.is_leaf), status: String(r.status), assigned: Boolean(r.assigned) }),
  );
}
