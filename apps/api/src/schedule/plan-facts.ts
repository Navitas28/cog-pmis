import { sql } from "drizzle-orm";
import { type Db } from "../common/db.module";

/**
 * What a project's plan has to weigh progress by: the one source of the facts that project status (HomeService,
 * domain model 19) and the baseline_no_value gap rule (ADR 0026) both read, so the two can never disagree.
 */
export interface PlanFacts {
  /** The active baseline: its name, whether any of its activities is dated, and whether its dated activities carry planned value. Null when none is active. */
  baseline: { name: string; dated: boolean; valued: boolean } | null;
  /** The project's allocations carry value (quantity x rate above 0). */
  hasAllocatedValue: boolean;
}

/** A plan: an active baseline with at least one dated activity, whether or not it carries value. */
export function hasPlan(f: PlanFacts): boolean {
  return !!f.baseline?.dated;
}

/**
 * Whether the plan lacks value to weigh progress by: null while it does not apply (no plan yet, or nothing allocated
 * carries value, so the missing rates or allocations come first), else the active baseline's name while its dated
 * activities carry no planned value, and false once they do.
 */
export function baselineWithoutValue(f: PlanFacts): string | false | null {
  if (!hasPlan(f) || !f.hasAllocatedValue) return null;
  return f.baseline!.valued ? false : f.baseline!.name;
}

/** The plan facts of each of a tenant's projects, in one query; every project asked for is in the answer. */
export async function planFacts(db: Db, tenantId: string, projectIds: readonly string[]): Promise<Map<string, PlanFacts>> {
  if (!projectIds.length) return new Map();
  const ids = sql.join(
    projectIds.map((i) => sql`${i}`),
    sql`, `,
  );
  const res = await db.execute(sql`
    select p.id as project_id, b.name,
      exists (
        select 1 from baseline_activities ba where ba.baseline_id = b.id and ba.tenant_id = b.tenant_id
          and ba.planned_start is not null and ba.planned_finish is not null
      ) as dated,
      -- Money stays in SQL: only whether it is above 0 comes out.
      coalesce((
        select sum(bal.planned_value) from baseline_allocations bal
        join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id and ba.tenant_id = bal.tenant_id
        where bal.baseline_id = b.id and bal.tenant_id = b.tenant_id and ba.planned_start is not null and ba.planned_finish is not null
      ), 0) > 0 as valued,
      exists (
        select 1 from allocations a join boq_items i on i.id = a.boq_item_id and i.tenant_id = a.tenant_id
        where a.tenant_id = p.tenant_id and a.project_id = p.id and a.quantity * coalesce(i.rate, 0) > 0
      ) as allocated
    from projects p
    left join baselines b on b.project_id = p.id and b.tenant_id = p.tenant_id and b.active
    where p.tenant_id = ${tenantId} and p.id in (${ids})
  `);
  return new Map(
    (res.rows as Record<string, unknown>[]).map((r) => [
      String(r.project_id),
      { baseline: r.name === null ? null : { name: String(r.name), dated: Boolean(r.dated), valued: Boolean(r.valued) }, hasAllocatedValue: Boolean(r.allocated) },
    ]),
  );
}
