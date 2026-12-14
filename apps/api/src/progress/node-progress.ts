/**
 * Value-weighted progress of every location node as of a date (domain model 8.4): the figures of progress/locations,
 * shared by it, the model timeline (one call per frame) and the node summary (one node, its subtree's allocations).
 *
 *   const plan = await loadActiveBaselinePlan(db, tenantId, projectId);           // or { subtreeOf: path } for one subtree
 *   const totals = rollUpProgress(nodes, allocations, plannedValueByAllocation(plan, asOf), ai);
 *
 * `allocations` carry their value (quantity x rate) and the value achieved by the date; the plan is spread over each
 * activity's baseline dates along its cost curve up to the date; AI figures are the latest, whatever the date.
 */
import type { CostCurve } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../common/db.module";
import type { AiEstimate } from "../observations/ai-estimate";
import { plannedFractionAt } from "../schedule/cost-loading";
import { rollUp, type RollupNode, type RollupResult } from "./rollup";

/** A slice of the active baseline's planned value on one allocation, with its activity's baseline dates and curve. */
export interface PlanSlice {
  allocationId: string;
  value: number;
  start: string;
  finish: string;
  curve: CostCurve;
}

/**
 * Planned value per allocation and activity in the project's active baseline (empty without one). With `subtreeOf`
 * (a location path), only allocations on that node or below it.
 */
export async function loadActiveBaselinePlan(db: Db, tenantId: string, projectId: string, options: { subtreeOf?: string } = {}): Promise<PlanSlice[]> {
  const inSubtree = options.subtreeOf
    ? sql`and exists (
        select 1 from allocations a join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
        where a.id = bal.allocation_id and a.tenant_id = bal.tenant_id and n.path <@ ${options.subtreeOf}::ltree
      )`
    : sql``;
  const res = await db.execute(sql`
    select bal.allocation_id, bal.planned_value, bal.cost_curve, ba.planned_start, ba.planned_finish
    from baseline_allocations bal
    join baselines b on b.id = bal.baseline_id and b.tenant_id = bal.tenant_id
    join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id and ba.tenant_id = bal.tenant_id
    where b.project_id = ${projectId} and b.tenant_id = ${tenantId} and b.active ${inSubtree}
  `);
  return (res.rows as Record<string, unknown>[]).map((r) => ({
    allocationId: String(r.allocation_id),
    value: Number(r.planned_value),
    start: String(r.planned_start),
    finish: String(r.planned_finish),
    curve: r.cost_curve as CostCurve,
  }));
}

/** Value planned done by the end of `asOf` per allocation. */
export function plannedValueByAllocation(plan: PlanSlice[], asOf: string): Map<string, number> {
  const out = new Map<string, number>();
  // Slices of one activity share its dates and usually its curve, so each fraction is worked out once.
  const fractions = new Map<string, number>();
  for (const p of plan) {
    const key = `${p.start}|${p.finish}|${p.curve}`;
    let fraction = fractions.get(key);
    if (fraction === undefined) fractions.set(key, (fraction = plannedFractionAt(p.start, p.finish, asOf, p.curve)));
    out.set(p.allocationId, (out.get(p.allocationId) ?? 0) + p.value * fraction);
  }
  return out;
}

/** An allocation as the roll-up reads it: its value and the value achieved by the date. */
export interface ValuedAllocation {
  id: string;
  locationNodeId: string;
  value: number;
  achieved: number;
}

/** Achieved, planned (value per allocation, from `plannedValueByAllocation`) and AI figures of every node, rolled up the tree. */
export function rollUpProgress(nodes: RollupNode[], allocations: ValuedAllocation[], planned: Map<string, number>, ai: Map<string, Pick<AiEstimate, "percent">>): Map<string, RollupResult> {
  return rollUp(
    nodes,
    allocations.map((a) => {
      const estimate = ai.get(a.id);
      return {
        locationNodeId: a.locationNodeId,
        value: a.value,
        achieved: a.achieved,
        planned: planned.get(a.id) ?? 0,
        ai: estimate ? { estimated: (estimate.percent / 100) * a.value } : undefined,
      };
    }),
  );
}
