import { Injectable } from "@nestjs/common";
import { can, type DataGap, type GapArea, gapPassedMessage, type GapRuleKey, HINDRANCE_REASON, homeWidgets, type ModuleKey } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { GapsService } from "../gaps/gaps.service";
import { liveFigures, periodTotals, snapshotFigures } from "../periods/periods";
import { ProjectAccessService } from "../projects/project-access.service";
import { ScheduleForecastService } from "../schedule/forecast.service";
import type { ActivityStatus } from "../schedule/schedule-calc";
import { SettingsService } from "../settings/settings.service";

const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** One period on the S-curve's target line: what the project was to have achieved by the period's end. */
export interface TargetPoint {
  periodId: string;
  start: string;
  end: string;
  status: string;
  /** The period's target, valued at each allocation's rate: the period report's target value. */
  targetValue: number;
  /** Achieved before the period started, at the same rates. */
  achievedBeforeValue: number;
  /** achievedBeforeValue plus targetValue. */
  targetCumValue: number;
  /** targetCumValue as a percent of the allocated value, the S-curve's basis. Null when the period has no targets. */
  targetPercent: number | null;
}

/** A milestone: a zero-length activity with no linked work (domain model 19). */
export interface Milestone {
  id: string;
  wbs: string;
  name: string;
  owner: string | null;
  /** The baseline's date, or the planned date without a baseline. */
  plannedDate: string | null;
  projectedDate: string | null;
  actualDate: string | null;
  status: ActivityStatus;
  delayDays: number | null;
  critical: boolean;
}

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
 * The "Project setup" widget (ADR 0023, 0026): the project's open data gaps, grouped by the area where each is fixed
 * (the first area of its rule), and the rules the role can see that have nothing open, so the counts add up.
 */
export interface ProjectSetup {
  /** Gap rules the role can see that apply to the project now (open or passed). */
  total: number;
  /** Of those, the rules with no open gap. */
  done: number;
  /** Groups ordered by their most serious gap (blocking first), gaps within a group as GapsService.check orders them. */
  groups: { area: GapArea; gaps: DataGap[] }[];
  /** The rules with no open gap (as many as done), in the catalogue's order, with their passed text in the project's words. */
  passed: { rule: GapRuleKey; message: string }[];
}

/**
 * Project manager home (domain model 19): what the project overview shows beyond the figures other screens already
 * serve. Each part reads the records its report reads (period figures, the schedule forecast, period reviews), so
 * the numbers match. Parts the role cannot view, or the layout hides, are null.
 */
@Injectable()
export class ProjectHomeService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly settings: SettingsService,
    private readonly forecasts: ScheduleForecastService,
    private readonly gaps: GapsService,
  ) {}

  async get(ctx: RequestContext, projectId: string) {
    const project = await this.access.get(ctx, projectId);
    const settings = await this.settings.forProject(ctx, project);
    const widgets = homeWidgets(settings.homeLayout, "project", ctx.access.fields);
    const wants = (widget: (typeof widgets)[number], module: ModuleKey) => widgets.includes(widget) && can(ctx.access, module, "view");
    const today = todayIn(project.timezone);
    const [setup, targets, milestones, hindrances] = await Promise.all([
      widgets.includes("setup") ? this.setup(ctx, projectId) : null,
      wants("s_curve", "periods") ? this.targetLine(ctx, projectId) : null,
      wants("milestones", "schedule") ? this.milestones(ctx, projectId) : null,
      wants("hindrances", "periods") ? this.hindrances(ctx, projectId, today) : null,
    ]);
    return { projectId, today, widgets, setup, targets, milestones, hindrances };
  }

  /**
   * The project's open gaps by area and the passed rules, from GapsService.review. Rules that do not apply to the
   * project yet are in neither, nor in the total. Null when the role can see no gap rule at all.
   */
  private async setup(ctx: RequestContext, projectId: string): Promise<ProjectSetup | null> {
    if (!this.gaps.visible(ctx).length) return null;
    const [{ open, passed }, { label }] = await Promise.all([this.gaps.review(ctx, projectId), projectLabels(this.db, ctx.tenantId, projectId)]);
    const groups = new Map<GapArea, DataGap[]>();
    for (const g of open) {
      const area = g.areas[0]!;
      groups.set(area, [...(groups.get(area) ?? []), g]);
    }
    return {
      total: open.length + passed.length,
      done: passed.length,
      groups: [...groups].map(([area, gaps]) => ({ area, gaps })),
      passed: passed.map((d) => ({ rule: d.key, message: gapPassedMessage(d.key, label) })),
    };
  }

  /** Per period, oldest first: achieved before it started plus its target, the period report's figures. */
  private async targetLine(ctx: RequestContext, projectId: string): Promise<TargetPoint[]> {
    const [periods, total] = await Promise.all([
      this.db.execute(sql`
        select id, start_date::text as start, end_date::text as "end", status from periods
        where project_id = ${projectId} and tenant_id = ${ctx.tenantId} order by start_date
      `),
      this.db.execute(sql`
        select coalesce(sum(a.quantity * coalesce(b.rate, 0)), 0) as allocated
        from allocations a join boq_items b on b.id = a.boq_item_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
      `),
    ]);
    const allocated = Number((total.rows[0] as { allocated?: string } | undefined)?.allocated ?? 0);
    const rows = periods.rows as {
      id: string;
      start: string;
      end: string;
      status: string;
    }[];
    return Promise.all(
      rows.map(async (p) => {
        const figures = p.status === "closed" ? await snapshotFigures(this.db, ctx.tenantId, p.id) : await liveFigures(this.db, ctx.tenantId, projectId, p.id, p);
        const { targetValue } = periodTotals(figures, 0);
        const achievedBeforeValue = r2(figures.reduce((s, f) => s + f.doneBefore * (f.rate ?? 0), 0));
        const targetCumValue = r2(achievedBeforeValue + targetValue);
        const hasTargets = figures.some((f) => f.target !== null);
        return {
          periodId: p.id,
          start: p.start,
          end: p.end,
          status: p.status,
          targetValue,
          achievedBeforeValue,
          targetCumValue,
          targetPercent: hasTargets && allocated > 0 ? r1((targetCumValue / allocated) * 100) : null,
        };
      }),
    );
  }

  /**
   * Zero-length activities with no linked work, by date, with the schedule forecast's dates and delay. The schedule
   * import keeps no milestone flag, so this is how a milestone is told apart (shortcut 83).
   */
  private async milestones(ctx: RequestContext, projectId: string): Promise<Milestone[]> {
    const [forecast, rows] = await Promise.all([
      this.forecasts.forProject(ctx, projectId),
      this.db.execute(sql`
        select a.id, a.wbs, a.name, a.owner_name, coalesce(ba.planned_finish, a.planned_finish)::text as planned_date
        from activities a
        left join (baseline_activities ba join baselines b on b.id = ba.baseline_id and b.active and b.tenant_id = ${ctx.tenantId})
          on ba.activity_id = a.id and ba.tenant_id = ${ctx.tenantId}
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and not a.is_summary
          and a.planned_start is not null and a.planned_start = a.planned_finish
          and not exists (select 1 from activity_allocations aa where aa.activity_id = a.id and aa.tenant_id = ${ctx.tenantId})
        order by coalesce(ba.planned_finish, a.planned_finish), a.sort
      `),
    ]);
    const byId = new Map(forecast.activities.map((f) => [f.id, f]));
    return (
      rows.rows as {
        id: string;
        wbs: string;
        name: string;
        owner_name: string | null;
        planned_date: string | null;
      }[]
    ).map((r) => {
      const f = byId.get(r.id);
      return {
        id: r.id,
        wbs: r.wbs,
        name: r.name,
        owner: r.owner_name,
        plannedDate: r.planned_date,
        projectedDate: f?.projectedFinish ?? null,
        actualDate: f?.actualFinish ?? null,
        status: f?.status ?? "not_started",
        delayDays: f?.delayDays ?? null,
        critical: f?.critical ?? false,
      };
    });
  }

  /** Open recovery actions of period reviews that gave the hindrance reason, soonest due first. */
  private async hindrances(ctx: RequestContext, projectId: string, today: string): Promise<Hindrance[]> {
    const res = await this.db.execute(sql`
      select ps.period_id, p.start_date::text as period_start, p.end_date::text as period_end, ps.allocation_id, ps.recovery_action,
             t.id as task_id, t.title, t.due_date::text as due_date, i.name as assignee_name, b.code as item_code, b.name as item_name, n.name as location_name
      from period_snapshots ps
      join periods p on p.id = ps.period_id and p.tenant_id = ps.tenant_id
      join tasks t on t.id = ps.task_id and t.tenant_id = ps.tenant_id
      left join identities i on i.id = t.assignee_id
      join allocations a on a.id = ps.allocation_id and a.tenant_id = ps.tenant_id
      join boq_items b on b.id = a.boq_item_id and b.tenant_id = ps.tenant_id
      join location_nodes n on n.id = a.location_node_id and n.tenant_id = ps.tenant_id
      where ps.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId} and ps.reason = ${HINDRANCE_REASON} and t.status = 'open'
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
}
