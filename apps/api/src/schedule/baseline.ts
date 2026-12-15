import { categoryKey, type CostCurve } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import * as s from "../db/schema";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type DbOrTx = Db | Tx;

/**
 * Freezes the current schedule as the active baseline (domain model 11). Earlier baselines stay for comparison.
 * Cost loading: each linked allocation's value (quantity x item rate) and cost (quantity x budget rate) are planned
 * by the activities it is linked to.
 * An allocation linked to several activities is split between them by link weight (even when the weights are equal),
 * so no value is counted twice.
 * Each row freezes the curve its value is spread along over the activity's planned dates (see cost-loading.ts): the
 * activity's own curve, else the curve of the item's category (a project setting), else linear.
 */
export async function freezeBaseline(
  db: DbOrTx,
  tenantId: string,
  projectId: string,
  actorId: string | null,
  name?: string,
  categoryCurves: Record<string, CostCurve> = {},
) {
  const byCategory = JSON.stringify(Object.fromEntries(Object.entries(categoryCurves).map(([k, v]) => [categoryKey(k), v])));
  await db.update(s.baselines).set({ active: false }).where(and(eq(s.baselines.projectId, projectId), eq(s.baselines.tenantId, tenantId)));
  const count = await db.execute(sql`select count(*)::int as n from baselines where project_id = ${projectId} and tenant_id = ${tenantId}`);
  const [baseline] = await db
    .insert(s.baselines)
    .values({ tenantId, projectId, name: name ?? `Baseline ${Number(count.rows[0]?.n ?? 0) + 1}`, active: true, frozenBy: actorId })
    .returning();
  await db.execute(sql`
    with links as (
      select aa.activity_id, aa.allocation_id, act.cost_curve,
             aa.weight / sum(aa.weight) over (partition by aa.allocation_id) as share
      from activity_allocations aa
      join activities act on act.id = aa.activity_id
      where act.project_id = ${projectId} and act.tenant_id = ${tenantId} and not act.is_summary
        and act.planned_start is not null and act.planned_finish is not null
    )
    insert into baseline_allocations (baseline_id, activity_id, allocation_id, tenant_id, planned_quantity, planned_value, planned_cost, cost_curve)
    select ${baseline!.id}, l.activity_id, l.allocation_id, ${tenantId},
           a.quantity * l.share, round(a.quantity * coalesce(b.rate, 0) * l.share, 2), round(a.quantity * coalesce(b.budget_rate, 0) * l.share, 2),
           coalesce(l.cost_curve, ${byCategory}::jsonb ->> lower(trim(b.category)), 'linear')
    from links l
    join allocations a on a.id = l.allocation_id and a.tenant_id = ${tenantId}
    join boq_items b on b.id = a.boq_item_id and b.tenant_id = ${tenantId}
  `);
  await db.execute(sql`
    insert into baseline_activities (baseline_id, activity_id, tenant_id, planned_start, planned_finish, planned_value)
    select ${baseline!.id}, act.id, act.tenant_id, act.planned_start, act.planned_finish,
           coalesce((select sum(ba.planned_value) from baseline_allocations ba where ba.baseline_id = ${baseline!.id} and ba.activity_id = act.id and ba.tenant_id = act.tenant_id), 0)
    from activities act
    where act.project_id = ${projectId} and act.tenant_id = ${tenantId}
  `);
  return baseline!;
}
