import type { CostCurve } from "@pmis/shared";
import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import type { RequestContext } from "../common/request-context";
import { latestAiEstimates } from "../observations/ai-estimate";
import { ProjectAccessService } from "../projects/project-access.service";
import { plannedFractionAt } from "../schedule/cost-loading";
import { measuredQuantities } from "../billing/measured";
import { pendingQuantities } from "../variations/variation-store";
import { itemPosition } from "./item-position";


/** Item position (domain model 13.3): scope, work and money per BOQ item and allocation, computed from records, never stored. */
@Injectable()
export class ItemPositionService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
  ) {}

  async get(ctx: RequestContext, projectId: string, asOfDate?: string) {
    const project = await this.access.get(ctx, projectId);
    const asOf = asOfDate ?? todayIn(project.timezone);
    const [items, allocs, plan, ai] = await Promise.all([
      this.db.execute(sql`
        select id, parent_id, code, name, unit, category, depth, sort, is_leaf, quantity, rate, status, original_quantity, non_tendered
        from boq_items where project_id = ${projectId} and tenant_id = ${ctx.tenantId}
      `),
      this.db.execute(sql`
        select a.id, a.boq_item_id, a.quantity, a.layer, a.from_chainage, a.to_chainage, a.side,
               n.id as location_id, n.name as location_name, n.code as location_code, n.path::text as location_path, n.sort as location_sort,
               (select pn.name from location_nodes pn where pn.id = n.parent_id and pn.tenant_id = n.tenant_id) as location_parent,
               coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done
        from allocations a join location_nodes n on n.id = a.location_node_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
        order by a.from_chainage nulls first, n.path
      `),
      this.db.execute(sql`
        select bal.allocation_id, bal.planned_quantity, bal.cost_curve, ba.planned_start, ba.planned_finish
        from baseline_allocations bal
        join baselines b on b.id = bal.baseline_id
        join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id
        where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and b.active
          and ba.planned_start is not null and ba.planned_finish is not null
      `),
      latestAiEstimates(this.db, ctx.tenantId, projectId),
    ]);
    const [pending, measured, billed] = await Promise.all([
      pendingQuantities(this.db, ctx.tenantId, projectId),
      measuredQuantities(this.db, ctx.tenantId, projectId, asOf),
      // Claimed: the latest bill sent to the customer by the date; certified: the latest bill certified by the date.
      this.db.execute(sql`
        with claimed as (
          select id from running_bills where project_id = ${projectId} and tenant_id = ${ctx.tenantId}
            and status in ('claimed', 'certified') and bill_date <= ${asOf} order by number desc limit 1
        ), certified as (
          select id from running_bills where project_id = ${projectId} and tenant_id = ${ctx.tenantId}
            and status = 'certified' and certified_on <= ${asOf} order by number desc limit 1
        )
        select l.allocation_id,
               max(case when l.bill_id = (select id from claimed) then l.claimed_quantity end) as claimed,
               max(case when l.bill_id = (select id from certified) then l.certified_quantity end) as certified,
               max(case when l.bill_id = (select id from certified) then l.certified_amount end) as certified_amount
        from running_bill_lines l
        where l.tenant_id = ${ctx.tenantId} and l.bill_id in (select id from claimed union select id from certified)
        group by l.allocation_id
      `),
    ]);
    const bills = new Map((billed.rows as Record<string, unknown>[]).map((r) => [String(r.allocation_id), r]));
    const planned = new Map<string, number>();
    for (const r of plan.rows as Record<string, unknown>[]) {
      const k = String(r.allocation_id);
      planned.set(k, (planned.get(k) ?? 0) + Number(r.planned_quantity) * plannedFractionAt(String(r.planned_start), String(r.planned_finish), asOf, r.cost_curve as CostCurve));
    }
    const itemRows = orderTree(items.rows as Record<string, unknown>[]);
    const allocRows = allocs.rows as Record<string, unknown>[];
    const pos = itemPosition(
      itemRows.map((i) => ({
        id: String(i.id),
        parentId: (i.parent_id as string) ?? null,
        quantity: i.is_leaf && i.quantity !== null ? Number(i.quantity) : null,
        rate: i.rate === null ? null : Number(i.rate),
        // Draft items have no original yet: their quantity is the original. Non-tendered items start from zero.
        originalQuantity: i.original_quantity !== null ? Number(i.original_quantity) : i.status === "draft" || i.status === "requested" ? undefined : 0,
        pendingQuantity: Number(pending.get(String(i.id))?.net ?? 0),
      })),
      allocRows.map((a) => ({
        id: String(a.id),
        boqItemId: String(a.boq_item_id),
        quantity: Number(a.quantity),
        planned: planned.get(String(a.id)) ?? 0,
        reported: Math.min(Number(a.done), Number(a.quantity)),
        aiPercent: ai.get(String(a.id))?.percent ?? null,
        measured: Number(measured.get(String(a.id)) ?? 0),
        claimed: Number(bills.get(String(a.id))?.claimed ?? 0),
        certified: Number(bills.get(String(a.id))?.certified ?? 0),
        certifiedAmount: Number(bills.get(String(a.id))?.certified_amount ?? 0),
      })),
    );
    const posItem = new Map(pos.items.map((p) => [p.id, p]));
    const posAlloc = new Map(pos.allocations.map((p) => [p.id, p]));
    return {
      asOf,
      hasPlan: plan.rows.length > 0,
      items: itemRows.map((i) => ({
        ...posItem.get(String(i.id))!,
        parentId: (i.parent_id as string) ?? null,
        code: String(i.code),
        name: String(i.name),
        unit: (i.unit as string) ?? null,
        depth: Number(i.depth),
        isLeaf: Boolean(i.is_leaf),
        status: String(i.status),
        nonTendered: Boolean(i.non_tendered),
        rate: i.rate === null ? null : Number(i.rate),
      })),
      allocations: allocRows.map((a) => {
        const est = ai.get(String(a.id));
        return {
          ...posAlloc.get(String(a.id))!,
          boqItemId: String(a.boq_item_id),
          locationId: String(a.location_id),
          locationName: String(a.location_name),
          locationParent: (a.location_parent as string) ?? null,
          locationCode: String(a.location_code),
          layer: (a.layer as string) ?? null,
          fromChainage: a.from_chainage === null ? null : Number(a.from_chainage),
          toChainage: a.to_chainage === null ? null : Number(a.to_chainage),
          side: (a.side as string) ?? null,
          aiConfidence: est?.confidence ?? null,
          aiCapturedAt: est?.capturedAt ?? null,
        };
      }),
    };
  }
}

/** Depth-first BOQ order: siblings by their sort index, then code (ltree order alone sorts by id). */
function orderTree(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const children = new Map<string | null, Record<string, unknown>[]>();
  for (const r of rows) {
    const k = (r.parent_id as string) ?? null;
    children.set(k, [...(children.get(k) ?? []), r]);
  }
  const out: Record<string, unknown>[] = [];
  const walk = (parent: string | null) => {
    for (const r of (children.get(parent) ?? []).sort((a, b) => Number(a.sort) - Number(b.sort) || String(a.code).localeCompare(String(b.code), undefined, { numeric: true }))) {
      out.push(r);
      walk(String(r.id));
    }
  };
  walk(null);
  return out;
}
