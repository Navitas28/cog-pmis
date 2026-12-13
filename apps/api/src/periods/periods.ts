/**
 * Period review records (domain model 12.6): open a period with proposed targets, compute its live figures,
 * and freeze them at close. Used by PeriodsService and by the demo seed, so both follow the same rules.
 */
import type { CalendarDef, CostCurve } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { measuredQuantities } from "../billing/measured";
import type { Db } from "../db/client";
import { periodActivitySnapshots, periodSnapshots, periods, periodTargets } from "../db/schema";
import { latestAiEstimates } from "../observations/ai-estimate";
import { projectForecast } from "../schedule/forecast.service";
import type { ActivityStatus } from "../schedule/schedule-calc";
import { activityShares, type ActivityLink, type ActivityShares } from "./activity-figures";
import { addDays, carriedOver, effectiveTarget, type PeriodRange, type PlanSlice, plannedBy, plannedInPeriod, proposedTarget, type ReviewInput, reviewStatus } from "./period-math";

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
  /** Approved measured quantity dated up to period end. Null on snapshots taken before it was frozen. */
  measured: number | null;
  /** Budget rate of the item, for the internal report's cost and margin. */
  budgetRate: number | null;
  /** Variance reason key, recovery action and its task: on the target while open, on the snapshot once closed. */
  reason: string | null;
  recoveryAction: string | null;
  taskId: string | null;
}

/** Figures per activity for one period, as at its last day (or today while it is open). */
export interface ActivityFigures extends ActivityShares {
  activityId: string;
  wbs: string;
  name: string;
  isSummary: boolean;
  sort: number;
  status: ActivityStatus;
  plannedStart: string | null;
  plannedFinish: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  projectedStart: string | null;
  projectedFinish: string | null;
  delayDays: number | null;
  critical: boolean;
}

/**
 * Value-weighted totals of a period: plan, effective target (carried-over work included) and achieved at each
 * allocation's rate, and the count behind target by more than thresholdPct.
 */
export function periodTotals(figures: (ReviewInput & { rate: number | null })[], thresholdPct: number) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  let planValue = 0;
  let targetValue = 0;
  let achievedValue = 0;
  let behind = 0;
  for (const f of figures) {
    const rate = f.rate ?? 0;
    planValue += f.plan * rate;
    targetValue += effectiveTarget(f) * rate;
    achievedValue += f.achieved * rate;
    if (reviewStatus(f, thresholdPct) === "behind") behind++;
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
    select a.id, a.quantity, b.rate, b.budget_rate,
           coalesce(sum(pe.quantity) filter (where pe.work_date < ${range.start}), 0) as done_before,
           coalesce(sum(pe.quantity) filter (where pe.work_date between ${range.start} and ${range.end}), 0) as achieved
    from allocations a
    join boq_items b on b.id = a.boq_item_id
    left join progress_entries pe on pe.allocation_id = a.id and pe.tenant_id = a.tenant_id
    where a.project_id = ${projectId} and a.tenant_id = ${tenantId}
    group by a.id, a.quantity, b.rate, b.budget_rate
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
  const targets = periodId
    ? await db.execute(sql`select allocation_id, target_quantity, reason, recovery_action, task_id from period_targets where period_id = ${periodId} and tenant_id = ${tenantId}`)
    : { rows: [] };
  const ai = await latestAiEstimates(db, tenantId, projectId);
  const measured = await measuredQuantities(db, tenantId, projectId, range.end);
  const slices = new Map<string, PlanSlice[]>();
  for (const r of plan.rows as Record<string, unknown>[]) {
    const k = String(r.allocation_id);
    slices.set(k, [...(slices.get(k) ?? []), { start: String(r.planned_start), finish: String(r.planned_finish), quantity: Number(r.planned_quantity), curve: r.cost_curve as CostCurve }]);
  }
  const target = new Map((targets.rows as Record<string, unknown>[]).map((r) => [String(r.allocation_id), r]));
  return (allocs.rows as Record<string, unknown>[]).map((a) => {
    const id = String(a.id);
    const s = slices.get(id) ?? [];
    const doneBefore = Number(a.done_before);
    const achieved = Number(a.achieved);
    const t = target.get(id);
    return {
      allocationId: id,
      allocated: Number(a.quantity),
      rate: a.rate === null ? null : Number(a.rate),
      plan: plannedInPeriod(s, range),
      planCumulative: plannedBy(s, range.end),
      target: t ? Number(t.target_quantity) : null,
      doneBefore,
      achieved,
      cumulative: doneBefore + achieved,
      aiPercent: ai.get(id)?.percent ?? null,
      measured: Number(measured.get(id) ?? 0),
      budgetRate: a.budget_rate === null ? null : Number(a.budget_rate),
      reason: (t?.reason as string | null | undefined) ?? null,
      recoveryAction: (t?.recovery_action as string | null | undefined) ?? null,
      taskId: (t?.task_id as string | null | undefined) ?? null,
    };
  });
}

/**
 * Live figures for every activity of a project over a period, as at `asOf` (the period's last day, or today while
 * it is open): dates and status from the schedule forecast with progress dated up to that day, planned dates and
 * planned share from the period's baseline, and the value-weighted shares of linked work from the allocation figures.
 */
export async function liveActivityFigures(
  db: Conn,
  a: { tenantId: string; projectId: string; periodId: string | null; range: PeriodRange; asOf: string; today: string; calendar: CalendarDef; allocations: PeriodFigures[] },
): Promise<ActivityFigures[]> {
  const { tenantId, projectId, periodId } = a;
  const baseline = periodId ? sql`bl.id = (select baseline_id from periods where id = ${periodId} and tenant_id = ${tenantId})` : sql`bl.active`;
  // Remaining work is scheduled from the day after asOf, or from today while the period is still running.
  const dataDate = a.asOf < a.today ? addDays(a.asOf, 1) : a.today;
  const forecast = await projectForecast(db, tenantId, projectId, { calendar: a.calendar, dataDate, progressThrough: a.asOf });
  // The code people see (activityCode): a P6 WBS summary by its WBS code, never by its key.
  const acts = await db.execute(sql`
    select act.id, coalesce(nullif(act.source_fields->>'wbsCode', ''), act.wbs) as wbs, act.name, act.is_summary, act.sort, act.planned_start::text as planned_start, act.planned_finish::text as planned_finish,
           ba.planned_start::text as base_start, ba.planned_finish::text as base_finish, (ba.activity_id is not null) as in_baseline
    from activities act
    left join (baseline_activities ba join baselines bl on bl.id = ba.baseline_id and bl.project_id = ${projectId} and bl.tenant_id = ${tenantId} and ${baseline})
      on ba.activity_id = act.id and ba.tenant_id = ${tenantId}
    where act.project_id = ${projectId} and act.tenant_id = ${tenantId}
    order by act.sort, act.wbs
  `);
  const links = await db.execute(sql`
    select aa.activity_id, aa.allocation_id, aa.weight / sum(aa.weight) over (partition by aa.allocation_id) as split
    from activity_allocations aa join activities act on act.id = aa.activity_id
    where act.project_id = ${projectId} and act.tenant_id = ${tenantId} and aa.tenant_id = ${tenantId}
  `);
  const plan = await db.execute(sql`
    select bal.activity_id, bal.planned_quantity, bal.cost_curve, ba.planned_start::text as planned_start, ba.planned_finish::text as planned_finish, b.rate
    from baseline_allocations bal
    join baselines bl on bl.id = bal.baseline_id
    join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id
    join allocations al on al.id = bal.allocation_id
    join boq_items b on b.id = al.boq_item_id
    where bl.project_id = ${projectId} and bl.tenant_id = ${tenantId} and ${baseline}
      and bal.tenant_id = ${tenantId} and ba.tenant_id = ${tenantId} and al.tenant_id = ${tenantId} and b.tenant_id = ${tenantId}
      and ba.planned_start is not null and ba.planned_finish is not null
  `);
  const figureOf = new Map(a.allocations.map((f) => [f.allocationId, f]));
  const linksOf = new Map<string, ActivityLink[]>();
  for (const r of links.rows as { activity_id: string; allocation_id: string; split: string }[]) {
    const f = figureOf.get(r.allocation_id);
    if (!f) continue;
    const link: ActivityLink = { allocated: f.allocated, rate: f.rate, split: Number(r.split), doneBefore: f.doneBefore, cumulative: f.cumulative, measured: f.measured };
    linksOf.set(r.activity_id, [...(linksOf.get(r.activity_id) ?? []), link]);
  }
  const planOf = new Map<string, (PlanSlice & { rate: number | null })[]>();
  for (const r of plan.rows as Record<string, unknown>[]) {
    const k = String(r.activity_id);
    const slice = { start: String(r.planned_start), finish: String(r.planned_finish), quantity: Number(r.planned_quantity), curve: r.cost_curve as CostCurve, rate: r.rate === null ? null : Number(r.rate) };
    planOf.set(k, [...(planOf.get(k) ?? []), slice]);
  }
  const forecastOf = new Map(forecast.activities.map((f) => [f.id, f]));
  return (acts.rows as Record<string, unknown>[]).map((r) => {
    const id = String(r.id);
    const f = forecastOf.get(id);
    const inBaseline = r.in_baseline === true;
    return {
      activityId: id,
      wbs: String(r.wbs),
      name: String(r.name),
      isSummary: r.is_summary === true,
      sort: Number(r.sort),
      status: f?.status ?? "not_started",
      plannedStart: ((inBaseline ? r.base_start : r.planned_start) as string | null) ?? null,
      plannedFinish: ((inBaseline ? r.base_finish : r.planned_finish) as string | null) ?? null,
      actualStart: f?.actualStart ?? null,
      actualFinish: f?.actualFinish ?? null,
      projectedStart: f?.projectedStart ?? null,
      projectedFinish: f?.projectedFinish ?? null,
      delayDays: f?.delayDays ?? null,
      critical: f?.critical ?? false,
      ...activityShares({ links: linksOf.get(id) ?? [], plan: planOf.get(id) ?? [] }, a.range),
    };
  });
}

/**
 * Opens a period and stores the proposed target per allocation: the baseline plan for the period plus the work
 * carried over into it (planned before it and not done), capped at the work left at its start. Allocations with
 * nothing planned or carried over get no target; the project manager can add one.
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
    .map((f) => ({ allocationId: f.allocationId, target: proposedTarget({ planned: f.plan, carriedOver: carriedOver(f), allocated: f.allocated, doneBefore: f.doneBefore }) }))
    .filter((t) => t.target > 1e-6);
  for (let i = 0; i < targets.length; i += 500) {
    await tx.insert(periodTargets).values(targets.slice(i, i + 500).map((t) => ({ periodId: period!.id, allocationId: t.allocationId, tenantId: a.tenantId, targetQuantity: q4(t.target) })));
  }
  return { period: period!, proposed: targets.length };
}

/**
 * Freezes plan, target, achieved, cumulative and AI estimate per allocation, and the behind-target threshold in
 * force, then marks the period closed. Any variance review recorded while open moves into the snapshot.
 */
export async function closePeriod(
  tx: Tx,
  a: { tenantId: string; projectId: string; periodId: string; range: PeriodRange; actorId: string | null; behindThresholdPct: number; calendar: CalendarDef; today: string },
) {
  const figures = await liveFigures(tx, a.tenantId, a.projectId, a.periodId, a.range);
  const activities = await liveActivityFigures(tx, { ...a, asOf: a.range.end, allocations: figures });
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
        // The target the period is reviewed against: the stored one, else the proposed one (carried-over work of a
        // period opened without it). Frozen, so the review never changes afterwards.
        targetQuantity: frozenTarget(f),
        achievedQuantity: q4(f.achieved),
        cumulativeQuantity: q4(f.cumulative),
        aiPercent: f.aiPercent === null ? null : f.aiPercent.toFixed(2),
        measuredQuantity: f.measured === null ? null : q4(f.measured),
        budgetRate: f.budgetRate === null ? null : f.budgetRate.toFixed(2),
        // A review recorded while the period was open carries into the snapshot, where it can still be edited.
        reason: f.reason,
        recoveryAction: f.recoveryAction,
        taskId: f.taskId,
      })),
    );
  }
  const pct = (n: number | null) => (n === null ? null : n.toFixed(2));
  for (let i = 0; i < activities.length; i += 500) {
    await tx.insert(periodActivitySnapshots).values(
      activities.slice(i, i + 500).map((f) => ({
        periodId: a.periodId,
        activityId: f.activityId,
        tenantId: a.tenantId,
        wbs: f.wbs,
        name: f.name,
        isSummary: f.isSummary,
        sort: f.sort,
        status: f.status,
        plannedStart: f.plannedStart,
        plannedFinish: f.plannedFinish,
        actualStart: f.actualStart,
        actualFinish: f.actualFinish,
        projectedStart: f.projectedStart,
        projectedFinish: f.projectedFinish,
        delayDays: f.delayDays,
        critical: f.critical,
        plannedPercent: pct(f.plannedPercent),
        achievedPercent: pct(f.achievedPercent),
        donePercent: pct(f.donePercent),
        measuredPercent: pct(f.measuredPercent),
      })),
    );
  }
  await tx.execute(sql`update periods set status = 'closed', closed_at = now(), closed_by = ${a.actorId}, behind_threshold_pct = ${a.behindThresholdPct.toFixed(2)} where id = ${a.periodId} and tenant_id = ${a.tenantId}`);
  return { snapshots: figures.length, activitySnapshots: activities.length };
}

/** The target frozen at close: the effective one when positive, else the stored one (null when none was stored). */
function frozenTarget(f: PeriodFigures): string | null {
  const t = effectiveTarget(f);
  return f.target === null && !(t > 1e-6) ? null : q4(t);
}

/** Frozen figures of a closed period. */
export async function snapshotFigures(db: Conn, tenantId: string, periodId: string): Promise<PeriodFigures[]> {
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
      // A closed period is reviewed against the target frozen at close; none frozen is a target of zero, never a
      // proposed one worked out again.
      target: r.target_quantity === null ? 0 : Number(r.target_quantity),
      doneBefore: cumulative - achieved,
      achieved,
      cumulative,
      aiPercent: r.ai_percent === null ? null : Number(r.ai_percent),
      measured: r.measured_quantity === null ? null : Number(r.measured_quantity),
      budgetRate: r.budget_rate === null ? null : Number(r.budget_rate),
      reason: (r.reason as string) ?? null,
      recoveryAction: (r.recovery_action as string) ?? null,
      taskId: (r.task_id as string) ?? null,
    };
  });
}

/** Frozen activity figures of a closed period, in schedule order. Empty for periods closed before activities were frozen. */
export async function snapshotActivityFigures(db: Conn, tenantId: string, periodId: string): Promise<ActivityFigures[]> {
  const res = await db.execute(sql`
    select activity_id, wbs, name, is_summary, sort, status, delay_days, critical, planned_percent, achieved_percent, done_percent, measured_percent,
           planned_start::text as planned_start, planned_finish::text as planned_finish, actual_start::text as actual_start,
           actual_finish::text as actual_finish, projected_start::text as projected_start, projected_finish::text as projected_finish
    from period_activity_snapshots where period_id = ${periodId} and tenant_id = ${tenantId} order by sort, wbs
  `);
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return (res.rows as Record<string, unknown>[]).map((r) => ({
    activityId: String(r.activity_id),
    wbs: String(r.wbs),
    name: String(r.name),
    isSummary: r.is_summary === true,
    sort: Number(r.sort),
    status: r.status as ActivityStatus,
    plannedStart: str(r.planned_start),
    plannedFinish: str(r.planned_finish),
    actualStart: str(r.actual_start),
    actualFinish: str(r.actual_finish),
    projectedStart: str(r.projected_start),
    projectedFinish: str(r.projected_finish),
    delayDays: num(r.delay_days),
    critical: r.critical === true,
    plannedPercent: num(r.planned_percent),
    achievedPercent: num(r.achieved_percent),
    donePercent: num(r.done_percent),
    measuredPercent: num(r.measured_percent),
  }));
}
