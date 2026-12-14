import { Injectable } from "@nestjs/common";
import { type CalendarDef, scheduleCalendarOf } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "../approvals/approval-registry";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import type { RequestContext } from "../common/request-context";
import { activities } from "../db/schema";
import { workDoneBy } from "../progress/as-of";
import { ProjectAccessService } from "../projects/project-access.service";
import { SettingsService } from "../settings/settings.service";
import { actualDatesFromProgress, type LinkedProgress } from "./actuals";
import { type ActivityStatus, type CalcDependency, calculateSchedule, type DependencyKind } from "./schedule-calc";

/** One allocation linked to an activity: its quantity, item rate and progress entries. */
type LinkedWork = LinkedProgress & { rate: number };

/** Forecast of one activity: actual dates from progress, projected dates, slack and delay (ADR 0014). */
export interface ActivityForecastRow {
  id: string;
  wbs: string;
  status: ActivityStatus;
  actualStart: string | null;
  actualFinish: string | null;
  projectedStart: string | null;
  projectedFinish: string | null;
  /** Total slack in working days of the project calendar. Null once done or without dates. */
  slackDays: number | null;
  critical: boolean;
  /** Calendar days the projected finish is after the baseline finish (planned finish without a baseline). */
  delayDays: number | null;
  /** The predecessor whose link pushed this work past its plan and the data date (schedule-calc `drivenBy`). */
  drivenById: string | null;
}

export interface ProjectForecast {
  /** The day the forecast is made on: today at the site. */
  dataDate: string;
  calendar: { key: string; name: string };
  projectedFinish: string | null;
  /** Latest finish in the active baseline; activities not in it (or all, without a baseline) count with their planned finish. */
  baselineFinish: string | null;
  delayDays: number | null;
  criticalCount: number;
  /** Activities on dependency loops, whose loop links are ignored. */
  loopActivityIds: string[];
  activities: ActivityForecastRow[];
}

/**
 * Schedule forecast of a project (domain model 11, ADR 0014): reads the schedule, its links, the active baseline and
 * the progress on linked work, and runs the calculation on the project's working calendar. Nothing is stored; the
 * forecast is recalculated on every read, so it follows every progress entry, correction and schedule import.
 */
@Injectable()
export class ScheduleForecastService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly settings: SettingsService,
  ) {}

  async forProject(ctx: RequestContext, projectId: string): Promise<ProjectForecast> {
    const project = await this.access.get(ctx, projectId);
    const calendar = scheduleCalendarOf(await this.settings.forProject(ctx, project));
    return projectForecast(this.db, ctx.tenantId, projectId, { calendar, dataDate: todayIn(project.timezone) });
  }
}

/**
 * The forecast calculation behind ScheduleForecastService, for callers that already hold the project's calendar.
 * With `progressThrough`, only progress dated up to that day counts: the forecast as it stood at the end of that
 * day (period close, backlog C7). Queries run one after another, so it also works inside a transaction.
 */
export async function projectForecast(
  db: Db | Tx,
  tenantId: string,
  projectId: string,
  opts: { calendar: CalendarDef; dataDate: string; progressThrough?: string },
): Promise<ProjectForecast> {
  const { calendar, dataDate, progressThrough } = opts;
  // Outline order, as the schedule screen lists them; without it the order changes as rows are updated.
  const acts = await db.select().from(activities).where(and(eq(activities.projectId, projectId), eq(activities.tenantId, tenantId))).orderBy(activities.sort, activities.wbs);
  const deps = await db.execute(sql`
    select d.predecessor_id, d.successor_id, d.kind, d.lag_days
    from activity_dependencies d join activities s on s.id = d.successor_id
    where s.project_id = ${projectId} and d.tenant_id = ${tenantId}
  `);
  const base = await db.execute(sql`
    select ba.activity_id, ba.planned_finish
    from baseline_activities ba join baselines b on b.id = ba.baseline_id
    where b.project_id = ${projectId} and b.tenant_id = ${tenantId} and b.active
  `);
  const links = await db.execute(sql`
    select aa.activity_id, a.id as allocation_id, a.quantity, coalesce(bi.rate, 0) as rate
    from activity_allocations aa
    join activities act on act.id = aa.activity_id
    join allocations a on a.id = aa.allocation_id
    join boq_items bi on bi.id = a.boq_item_id
    where act.project_id = ${projectId} and act.tenant_id = ${tenantId}
  `);
  const progress = await db.execute(sql`
    select allocation_id, work_date::text as work_date, sum(quantity) as quantity
    from progress_entries where project_id = ${projectId} and tenant_id = ${tenantId}
      ${workDoneBy(progressThrough, sql`work_date`)}
    group by allocation_id, work_date
  `);

  const entriesOf = new Map<string, LinkedProgress["entries"]>();
  for (const r of progress.rows as { allocation_id: string; work_date: string; quantity: string }[]) {
    entriesOf.set(r.allocation_id, [...(entriesOf.get(r.allocation_id) ?? []), { workDate: r.work_date, quantity: Number(r.quantity) }]);
  }
  const linksOf = new Map<string, LinkedWork[]>();
  for (const r of links.rows as { activity_id: string; allocation_id: string; quantity: string; rate: string }[]) {
    const l: LinkedWork = { quantity: Number(r.quantity), rate: Number(r.rate), entries: entriesOf.get(r.allocation_id) ?? [] };
    linksOf.set(r.activity_id, [...(linksOf.get(r.activity_id) ?? []), l]);
  }
  const baselineFinish = new Map((base.rows as { activity_id: string; planned_finish: string | null }[]).map((r) => [r.activity_id, r.planned_finish]));
  const hasBaseline = base.rows.length > 0;

  // Activities with linked work take their actual dates from progress; others keep the dates recorded on them.
  const input = acts.map((a) => {
    const linked = linksOf.get(a.id);
    // As at progressThrough, dates recorded on the activity after that day had not happened yet.
    const recorded = (d: string | null) => (d && progressThrough && d > progressThrough ? null : d);
    const actual = linked?.length && !a.isSummary ? actualDatesFromProgress(linked) : { actualStart: recorded(a.actualStart), actualFinish: recorded(a.actualFinish) };
    return {
      id: a.id,
      wbs: a.wbs,
      parentId: a.parentId,
      isSummary: a.isSummary,
      plannedStart: a.plannedStart,
      plannedFinish: a.plannedFinish,
      ...actual,
      percentDone: linked?.length ? percentDone(linked) : null,
      baselineFinish: hasBaseline ? (baselineFinish.get(a.id) ?? null) : null,
    };
  });
  const result = calculateSchedule({
    activities: input,
    dependencies: (deps.rows as { predecessor_id: string; successor_id: string; kind: string; lag_days: number }[]).map(
      (d): CalcDependency => ({ predecessorId: d.predecessor_id, successorId: d.successor_id, kind: d.kind as DependencyKind, lagDays: Number(d.lag_days) }),
    ),
    calendar,
    dataDate,
  });

  const rows = input.map((a): ActivityForecastRow => {
    const f = result.activities.get(a.id)!;
    return {
      id: a.id,
      wbs: a.wbs,
      status: f.status,
      actualStart: a.isSummary ? null : a.actualStart,
      actualFinish: a.isSummary ? null : a.actualFinish,
      projectedStart: f.projectedStart,
      projectedFinish: f.projectedFinish,
      slackDays: f.slackDays,
      critical: f.critical,
      delayDays: f.delayDays,
      drivenById: f.drivenBy,
    };
  });
  const leaves = input.filter((a) => !a.isSummary);
  const reference = leaves.map((a) => a.baselineFinish ?? a.plannedFinish).filter((d): d is string => !!d).sort().at(-1) ?? null;
  return {
    dataDate,
    calendar: { key: calendar.key, name: calendar.name },
    projectedFinish: result.projectedFinish,
    baselineFinish: reference,
    delayDays: result.delayDays,
    criticalCount: rows.filter((r, i) => r.critical && !input[i]!.isSummary).length,
    loopActivityIds: result.loopActivityIds,
    activities: rows,
  };
}

/** Share of linked work done, weighted by value; by quantity when the linked work has no value. Done is capped at each allocation's quantity. */
function percentDone(links: LinkedWork[]): number | null {
  const parts = links
    .filter((l) => l.quantity > 0)
    .map((l) => ({ share: Math.min(1, Math.max(0, l.entries.reduce((s, e) => s + e.quantity, 0) / l.quantity)), value: l.quantity * l.rate }));
  if (!parts.length) return null;
  const value = parts.reduce((s, p) => s + p.value, 0);
  return value > 0 ? parts.reduce((s, p) => s + p.share * p.value, 0) / value : parts.reduce((s, p) => s + p.share, 0) / parts.length;
}
