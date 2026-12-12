/**
 * Period review records (domain model 12.6): open a period with proposed targets, compute its live figures,
 * and freeze them at close. Used by PeriodsService and by the demo seed, so both follow the same rules.
 */
import type { CostCurve } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { periodSnapshots, periods, periodTargets } from "../db/schema";
import { latestAiEstimates } from "../observations/ai-estimate";
import { isBehind, type PeriodRange, type PlanSlice, plannedBy, plannedInPeriod, proposedTarget } from "./period-math";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Conn = Db | Tx;

const q4 = (n: number) => (Math.round(n * 10_000) / 10_000).toFixed(4);

/** Figures per allocation for one period, before any formatting. */
export interface PeriodFigures {
  allocationId: string;
  allocated: number;
  rate: number | null;
  /** Planned inside the period. */
  plan: number;
  /** Planned by period end. */
  planCumulative: number;
  target: number | null;
  /** Entries dated before the period. */
  doneBefore: number;
  /** Entries dated in the period. */
  achieved: number;
  /** Entries dated up to period end. */
  cumulative: number;
  aiPercent: number | null;
}

/** Value-weighted totals of a period: plan, target and achieved at each allocation's rate, and the count behind target by more than thresholdPct. */
export function periodTotals(figures: Pick<PeriodFigures, "rate" | "plan" | "target" | "achieved">[], thresholdPct: number) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  let planValue = 0;
  let targetValue = 0;
  let achievedValue = 0;
  let behind = 0;
  for (const f of figures) {
    const rate = f.rate ?? 0;
    planValue += f.plan * rate;
    targetValue += (f.target ?? 0) * rate;
    achievedValue += f.achieved * rate;
    if (isBehind(f, thresholdPct)) behind++;
  }
  return { planValue: r2(planValue), targetValue: r2(targetValue), achievedValue: r2(achievedValue), behind };
}

/**
 * Live figures for every allocation of a project over a period. Plan comes from the baseline the period opened
 * with (the active one when no period exists yet), so freezing a new baseline never moves an open period's plan.
 */
export async function liveFigures(db: Conn, tenantId: string, projectId: string, periodId: string | null, range: PeriodRange): Promise<PeriodFigures[]> {
  // Sequential on purpose: inside a transaction all queries share one client.
  const allocs = await db.execute(sql`
    select a.id, a.quantity, b.rate,
           coalesce(sum(pe.quantity) filter (where pe.work_date < ${range.start}), 0) as done_before,
           coalesce(sum(pe.quantity) filter (where pe.work_date between ${range.start} and ${range.end}), 0) as achieved
    from allocations a
    join boq_items b on b.id = a.boq_item_id
    left join progress_entries pe on pe.allocation_id = a.id and pe.tenant_id = a.tenant_id
    where a.project_id = ${projectId} and a.tenant_id = ${tenantId}
    group by a.id, a.quantity, b.rate
  `);
  const plan = await db.execute(sql`
    select bal.allocation_id, bal.planned_quantity, bal.cost_curve, ba.planned_start, ba.planned_finish
    from baseline_allocations bal
    join baselines bl on bl.id = bal.baseline_id
    join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id
    where bl.project_id = ${projectId} and bl.tenant_id = ${tenantId}
      and ${periodId ? sql`bl.id = (select baseline_id from periods where id = ${periodId} and tenant_id = ${tenantId})` : sql`bl.active`}
      and ba.planned_start is not null and ba.planned_finish is not null
  `);
  const targets = periodId ? await db.execute(sql`select allocation_id, target_quantity from period_targets where period_id = ${periodId} and tenant_id = ${tenantId}`) : { rows: [] };
  const ai = await latestAiEstimates(db, tenantId, projectId);
  const slices = new Map<string, PlanSlice[]>();
  for (const r of plan.rows as Record<string, unknown>[]) {
    const k = String(r.allocation_id);
    slices.set(k, [...(slices.get(k) ?? []), { start: String(r.planned_start), finish: String(r.planned_finish), quantity: Number(r.planned_quantity), curve: r.cost_curve as CostCurve }]);
  }
  const target = new Map((targets.rows as Record<string, unknown>[]).map((r) => [String(r.allocation_id), Number(r.target_quantity)]));
  return (allocs.rows as Record<string, unknown>[]).map((a) => {
    const id = String(a.id);
    const s = slices.get(id) ?? [];
    const doneBefore = Number(a.done_before);
    const achieved = Number(a.achieved);
    return {
      allocationId: id,
      allocated: Number(a.quantity),
      rate: a.rate === null ? null : Number(a.rate),
      plan: plannedInPeriod(s, range),
      planCumulative: plannedBy(s, range.end),
      target: target.get(id) ?? null,
      doneBefore,
      achieved,
      cumulative: doneBefore + achieved,
      aiPercent: ai.get(id)?.percent ?? null,
    };
  });
}

/**
 * Opens a period and stores the proposed target per allocation: the baseline plan for the period, capped at the
 * work left at its start. Allocations with nothing planned get no target; the project manager can add one.
 */
export async function openPeriod(tx: Tx, a: { tenantId: string; projectId: string; kind: string; range: PeriodRange }) {
  const active = await tx.execute(sql`select id from baselines where project_id = ${a.projectId} and tenant_id = ${a.tenantId} and active limit 1`);
  const [period] = await tx
    .insert(periods)
    .values({
      tenantId: a.tenantId,
      projectId: a.projectId,
      kind: a.kind,
      startDate: a.range.start,
      endDate: a.range.end,
      status: "open",
      baselineId: (active.rows[0] as { id?: string } | undefined)?.id ?? null,
    })
    .returning();
  const figures = await liveFigures(tx, a.tenantId, a.projectId, null, a.range);
  const targets = figures
    .map((f) => ({ allocationId: f.allocationId, target: proposedTarget({ planned: f.plan, allocated: f.allocated, doneBefore: f.doneBefore }) }))
    .filter((t) => t.target > 1e-6);
  for (let i = 0; i < targets.length; i += 500) {
    await tx.insert(periodTargets).values(targets.slice(i, i + 500).map((t) => ({ periodId: period!.id, allocationId: t.allocationId, tenantId: a.tenantId, targetQuantity: q4(t.target) })));
  }
  return { period: period!, proposed: targets.length };
}

/**
 * Freezes plan, target, achieved, cumulative and AI estimate per allocation, and the behind-target threshold in
 * force, then marks the period closed.
 */
export async function closePeriod(tx: Tx, a: { tenantId: string; projectId: string; periodId: string; range: PeriodRange; actorId: string | null; behindThresholdPct: number }) {
  const figures = await liveFigures(tx, a.tenantId, a.projectId, a.periodId, a.range);
  for (let i = 0; i < figures.length; i += 500) {
    await tx.insert(periodSnapshots).values(
      figures.slice(i, i + 500).map((f) => ({
        periodId: a.periodId,
        allocationId: f.allocationId,
        tenantId: a.tenantId,
        allocatedQuantity: q4(f.allocated),
        rate: f.rate === null ? null : f.rate.toFixed(2),
        planQuantity: q4(f.plan),
        planCumulativeQuantity: q4(f.planCumulative),
        targetQuantity: f.target === null ? null : q4(f.target),
        achievedQuantity: q4(f.achieved),
        cumulativeQuantity: q4(f.cumulative),
        aiPercent: f.aiPercent === null ? null : f.aiPercent.toFixed(2),
      })),
    );
  }
  await tx.execute(sql`update periods set status = 'closed', closed_at = now(), closed_by = ${a.actorId}, behind_threshold_pct = ${a.behindThresholdPct.toFixed(2)} where id = ${a.periodId} and tenant_id = ${a.tenantId}`);
  return { snapshots: figures.length };
}

/** Frozen figures of a closed period. */
export async function snapshotFigures(db: Conn, tenantId: string, periodId: string): Promise<(PeriodFigures & { reason: string | null; recoveryAction: string | null; taskId: string | null })[]> {
  const res = await db.execute(sql`
    select * from period_snapshots where period_id = ${periodId} and tenant_id = ${tenantId}
  `);
  return (res.rows as Record<string, unknown>[]).map((r) => {
    const cumulative = Number(r.cumulative_quantity);
    const achieved = Number(r.achieved_quantity);
    return {
      allocationId: String(r.allocation_id),
      allocated: Number(r.allocated_quantity),
      rate: r.rate === null ? null : Number(r.rate),
      plan: Number(r.plan_quantity),
      planCumulative: Number(r.plan_cumulative_quantity),
      target: r.target_quantity === null ? null : Number(r.target_quantity),
      doneBefore: cumulative - achieved,
      achieved,
      cumulative,
      aiPercent: r.ai_percent === null ? null : Number(r.ai_percent),
      reason: (r.reason as string) ?? null,
      recoveryAction: (r.recovery_action as string) ?? null,
      taskId: (r.task_id as string) ?? null,
    };
  });
}
