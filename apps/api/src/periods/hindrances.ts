import { HINDRANCE_REASON } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../common/db.module";

/** A hindrance: the open recovery action of an item behind target for the hindrance variance reason. */
export interface Hindrance {
  periodId: string;
  periodStart: string;
  periodEnd: string;
  allocationId: string;
  itemCode: string;
  itemName: string;
  locationName: string;
  recoveryAction: string;
  task: {
    id: string;
    title: string;
    dueDate: string | null;
    overdue: boolean;
    assigneeName: string | null;
  };
}

/**
 * Open recovery actions of period reviews that gave the hindrance reason, soonest due first: the project home's
 * hindrances, and with `subtreeOf` (a location path) the node summary's, for work on that node or below it.
 * A task is overdue when its due date is before `today`.
 */
export async function openHindrances(db: Db, tenantId: string, projectId: string, today: string, options: { subtreeOf?: string } = {}): Promise<Hindrance[]> {
  const res = await db.execute(sql`
    select ps.period_id, p.start_date::text as period_start, p.end_date::text as period_end, ps.allocation_id, ps.recovery_action,
           t.id as task_id, t.title, t.due_date::text as due_date, i.name as assignee_name, b.code as item_code, b.name as item_name, concat_ws(' · ', (select pn.name from location_nodes pn where pn.id = n.parent_id and pn.tenant_id = n.tenant_id), n.name) as location_name
    from period_snapshots ps
    join periods p on p.id = ps.period_id and p.tenant_id = ps.tenant_id
    join tasks t on t.id = ps.task_id and t.tenant_id = ps.tenant_id
    left join identities i on i.id = t.assignee_id
    join allocations a on a.id = ps.allocation_id and a.tenant_id = ps.tenant_id
    join boq_items b on b.id = a.boq_item_id and b.tenant_id = ps.tenant_id
    join location_nodes n on n.id = a.location_node_id and n.tenant_id = ps.tenant_id
    where ps.tenant_id = ${tenantId} and p.project_id = ${projectId} and ps.reason = ${HINDRANCE_REASON} and t.status = 'open'
      ${options.subtreeOf ? sql`and n.path <@ ${options.subtreeOf}::ltree` : sql``}
    order by t.due_date nulls last, p.start_date, b.code
  `);
  return (res.rows as Record<string, string | null>[]).map((r) => {
    const due = r.due_date ?? null;
    return {
      periodId: r.period_id!,
      periodStart: r.period_start!,
      periodEnd: r.period_end!,
      allocationId: r.allocation_id!,
      itemCode: r.item_code!,
      itemName: r.item_name!,
      locationName: r.location_name!,
      recoveryAction: r.recovery_action ?? "",
      task: {
        id: r.task_id!,
        title: r.title!,
        dueDate: due,
        overdue: due !== null && due < today,
        assigneeName: r.assignee_name ?? null,
      },
    };
  });
}
