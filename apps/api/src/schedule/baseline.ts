import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import * as s from "../db/schema";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type DbOrTx = Db | Tx;

/**
 * Freezes the current schedule as the active baseline.
 * Cost loading: each activity's planned value is the value of its linked allocations (quantity x item rate).
 * The value is spread linearly over the activity's planned dates when curves are computed (domain model 11).
 */
export async function freezeBaseline(db: DbOrTx, tenantId: string, projectId: string, actorId: string | null, name?: string) {
  await db.update(s.baselines).set({ active: false }).where(and(eq(s.baselines.projectId, projectId), eq(s.baselines.tenantId, tenantId)));
  const count = await db.execute(sql`select count(*)::int as n from baselines where project_id = ${projectId}`);
  const [baseline] = await db
    .insert(s.baselines)
    .values({ tenantId, projectId, name: name ?? `Baseline ${Number(count.rows[0]?.n ?? 0) + 1}`, active: true, frozenBy: actorId })
    .returning();
  await db.execute(sql`
    insert into baseline_activities (baseline_id, activity_id, tenant_id, planned_start, planned_finish, planned_value)
    select ${baseline!.id}, act.id, act.tenant_id, act.planned_start, act.planned_finish,
           coalesce((
             select sum(a.quantity * coalesce(b.rate, 0))
             from activity_allocations aa
             join allocations a on a.id = aa.allocation_id
             join boq_items b on b.id = a.boq_item_id
             where aa.activity_id = act.id
           ), 0)
    from activities act
    where act.project_id = ${projectId} and act.tenant_id = ${tenantId} and not act.is_summary
  `);
  return baseline!;
}
