import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { formatChainage, type PeriodOpenInput, type PeriodTargetsInput, scheduleCalendarOf, sees, type Settings, varianceReasonLabel, type VarianceReviewInput } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { projectLabels } from "../common/labels";
import { formatDate, todayIn } from "../common/dates";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { ProjectsService } from "../projects/projects.service";
import { SettingsService } from "../settings/settings.service";
import { TasksService } from "../tasks/tasks.service";
import { addDays, carriedOver, effectiveTarget, nextPeriod, type PeriodRange, periodContaining, reviewStatus } from "./period-math";
import { type PeriodReportModel, renderPeriodReport, type ReportItem, type ReportVersion, reportDate } from "./period-report";
import { type ActivityFigures, closePeriod, liveActivityFigures, liveFigures, openPeriod, type PeriodFigures, periodTotals, snapshotActivityFigures, snapshotFigures } from "./periods";

const EPS = 1e-6;
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

interface PeriodRow {
  id: string;
  kind: string;
  start: string;
  end: string;
  status: "open" | "closed";
  closedAt: string | null;
  /** Frozen at close; null while open. */
  behindThresholdPct: number | null;
}

/** The behind-target threshold of a period: frozen at close, else the current setting. */
const thresholdOf = (p: Pick<PeriodRow, "behindThresholdPct">, settings: Settings) => p.behindThresholdPct ?? settings.periodBehindThresholdPct;


/**
 * Period review (domain model 12.6): targets, close into a frozen snapshot, variance review with recovery tasks.
 * Plan comes from the active baseline and is never edited; achieved is the sum of entries dated in the period.
 */
@Injectable()
export class PeriodsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly tasks: TasksService,
  ) {}

  async list(ctx: RequestContext, projectId: string) {
    const project = await this.access.get(ctx, projectId);
    const settings = await this.settings.forProject(ctx, project);
    const rule = settings.period;
    const today = todayIn(project.timezone);
    const rows = await this.periods(ctx, projectId);
    const summaries = await Promise.all(rows.map((p) => this.figures(ctx, projectId, p).then((f) => periodTotals(f, thresholdOf(p, settings)))));
    const open = rows.find((p) => p.status === "open");
    const latest = rows[0];
    const next = latest ? nextPeriod(rule, latest) : periodContaining(rule, today);
    return {
      kind: rule.kind,
      rule,
      today,
      next: { ...next, canOpen: !open && next.start <= today, blockedBy: open ? open.id : null },
      periods: rows.map((p, i) => ({ ...p, summary: summaries[i]! })),
    };
  }

  async get(ctx: RequestContext, projectId: string, periodId: string) {
    const project = await this.access.get(ctx, projectId);
    const settings = await this.settings.forProject(ctx, project);
    const period = await this.period(ctx, projectId, periodId);
    const thresholdPct = thresholdOf(period, settings);
    const [figures, info] = await Promise.all([this.figures(ctx, projectId, period), this.allocationInfo(ctx, projectId)]);
    const activities = await this.activityFigures(ctx, projectId, period, figures, settings, todayIn(project.timezone));
    const taskIds = figures.map((f) => f.taskId).filter((x): x is string => !!x);
    const taskById = new Map((await this.tasksByIds(ctx, taskIds)).map((t) => [t.id, t]));
    const rows = figures
      .map((f) => ({ f, carried: carriedOver(f), target: effectiveTarget(f), status: reviewStatus(f, thresholdPct) }))
      // Listed: anything planned, carried over, targeted, done or reviewed in the period.
      .filter(({ f, carried, target }) => f.plan > EPS || carried > EPS || target > EPS || Math.abs(f.achieved) > EPS || f.reason)
      .map(({ f, carried, target, status }) => {
        const a = info.get(f.allocationId);
        return {
          allocationId: f.allocationId,
          itemCode: a?.itemCode ?? "",
          itemName: a?.itemName ?? "",
          unit: a?.unit ?? null,
          locationName: a?.locationName ?? "",
          /** Names of the location's parents from the top, for example "Building A › Tower 1". */
          locationTrail: a?.locationTrail ?? "",
          locationOrder: a?.locationOrder ?? 0,
          layer: a?.layer ?? null,
          fromChainage: a?.fromChainage ?? null,
          toChainage: a?.toChainage ?? null,
          side: a?.side ?? null,
          allocated: r4(f.allocated),
          rate: f.rate,
          plan: r4(f.plan),
          planCumulative: r4(f.planCumulative),
          /** Planned before the period and not done by its start. */
          carriedOver: r4(carried),
          /** The stored target, else the proposed one: plan plus carried-over work, capped at the work left. */
          target: r4(target),
          /** False when no target was stored and the proposed one applies. */
          targetSet: f.target !== null,
          achieved: r4(f.achieved),
          cumulative: r4(f.cumulative),
          aiPercent: f.aiPercent,
          measured: f.measured === null ? null : r4(f.measured),
          variance: r4(f.achieved - target),
          status,
          behind: status === "behind",
          reason: f.reason ?? null,
          recoveryAction: f.recoveryAction ?? null,
          task: f.taskId ? (taskById.get(f.taskId) ?? null) : null,
        };
      })
      .sort((x, y) => (x.fromChainage ?? 0) - (y.fromChainage ?? 0) || x.locationOrder - y.locationOrder || x.itemCode.localeCompare(y.itemCode, undefined, { numeric: true }));
    const previous = await this.db.execute(sql`
      select id from periods where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and start_date < ${period.start} order by start_date desc limit 1
    `);
    const prevId = (previous.rows[0] as { id?: string } | undefined)?.id ?? null;
    return {
      period: { ...period, summary: periodTotals(figures, thresholdPct) },
      thresholdPct,
      /** Every variance reason, retired ones included so past reviews keep their label. Only active ones can be chosen. */
      reasons: settings.varianceReasons,
      rows,
      /** Per activity as at the period's last day: frozen once closed (empty for periods closed before C7). */
      activities: activities.map(roundActivity),
      /** Recovery actions checked in this review: all of the previous period's, and any still open from earlier ones. */
      carriedActions: prevId ? await this.carriedTasks(ctx, projectId, prevId, period.start) : [],
      previousPeriodId: prevId,
    };
  }

  async open(ctx: RequestContext, projectId: string, input: PeriodOpenInput) {
    const project = await this.access.get(ctx, projectId);
    const rule = (await this.settings.forProject(ctx, project)).period;
    const today = todayIn(project.timezone);
    return this.db.transaction(async (tx) => {
      // Serialise opening per project, so two requests never open the same period twice.
      await tx.execute(sql`select id from projects where id = ${projectId} and tenant_id = ${ctx.tenantId} for update`);
      const existing = await tx.execute(sql`
        select id, start_date::text as start, end_date::text as "end", status from periods
        where project_id = ${projectId} and tenant_id = ${ctx.tenantId} order by start_date desc
      `);
      const rows = existing.rows as { id: string; start: string; end: string; status: string }[];
      const open = rows.find((p) => p.status === "open");
      if (open) throw new ConflictException(`Close the open period (${open.start} to ${open.end}) before opening the next`);
      if (input.startDate && input.startDate > today) throw new BadRequestException("A period cannot start in the future");
      const range: PeriodRange = rows[0] ? nextPeriod(rule, rows[0]) : periodContaining(rule, input.startDate ?? today);
      if (range.start > today) throw new ConflictException(`The next period starts on ${range.start}`);
      const { period, proposed } = await openPeriod(tx, { tenantId: ctx.tenantId, projectId, kind: rule.kind, range });
      await this.audit.record(ctx, { action: "open_period", entityType: "period", entityId: period.id, after: { ...range, proposedTargets: proposed } }, tx);
      return { ...this.toPeriod(period), summary: null };
    });
  }

  async setTargets(ctx: RequestContext, projectId: string, periodId: string, input: PeriodTargetsInput) {
    await this.access.get(ctx, projectId);
    return this.db.transaction(async (tx) => {
      const period = await this.lockPeriod(tx, ctx, projectId, periodId);
      if (period.status !== "open") throw new ConflictException("Targets of a closed period cannot change");
      const ids = [...new Set(input.targets.map((t) => t.allocationId))];
      if (ids.length !== input.targets.length) throw new BadRequestException("Each allocation can appear once");
      const res = await tx.execute(sql`
        select a.id, a.quantity, coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id and pe.work_date < ${period.start}), 0) as done_before
        from allocations a where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and a.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
      `);
      const left = new Map((res.rows as Record<string, unknown>[]).map((r) => [String(r.id), Math.max(0, Number(r.quantity) - Number(r.done_before))]));
      for (const t of input.targets) {
        if (!left.has(t.allocationId)) throw new BadRequestException("Allocation not found in this project");
        if (t.targetQuantity > left.get(t.allocationId)! + EPS) throw new BadRequestException(`Target ${t.targetQuantity} is more than the ${r4(left.get(t.allocationId)!)} left to do at period start`);
      }
      const before = await tx.execute(sql`select allocation_id, target_quantity from period_targets where period_id = ${periodId} and tenant_id = ${ctx.tenantId} and allocation_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
      for (const t of input.targets) {
        await tx.execute(sql`
          insert into period_targets (period_id, allocation_id, tenant_id, target_quantity) values (${periodId}, ${t.allocationId}, ${ctx.tenantId}, ${r4(t.targetQuantity).toFixed(4)})
          on conflict (period_id, allocation_id) do update set target_quantity = excluded.target_quantity
        `);
      }
      await this.audit.record(ctx, { action: "set_targets", entityType: "period", entityId: periodId, before: before.rows, after: input.targets }, tx);
      return { updated: input.targets.length };
    });
  }

  async close(ctx: RequestContext, projectId: string, periodId: string) {
    const project = await this.access.get(ctx, projectId);
    const settings = await this.settings.forProject(ctx, project);
    const today = todayIn(project.timezone);
    return this.db.transaction(async (tx) => {
      const period = await this.lockPeriod(tx, ctx, projectId, periodId);
      if (period.status !== "open") throw new ConflictException("This period is already closed");
      if (period.end >= today) throw new ConflictException(`This period runs until ${formatDate(period.end)}. It can be closed from ${formatDate(addDays(period.end, 1))}, so its snapshot holds all of its work.`);
      const behindThresholdPct = settings.periodBehindThresholdPct;
      const { snapshots, activitySnapshots } = await closePeriod(tx, { tenantId: ctx.tenantId, projectId, periodId, range: period, actorId: ctx.identityId, behindThresholdPct, calendar: scheduleCalendarOf(settings), today });
      await this.audit.record(ctx, { action: "close_period", entityType: "period", entityId: periodId, after: { snapshots, activitySnapshots, behindThresholdPct } }, tx);
      return { id: periodId, status: "closed", snapshots, activitySnapshots };
    });
  }

  /**
   * Reason and recovery action for an item behind target (domain model 12.6). The action becomes a task for its owner.
   * While the period is open the item must already be behind on live figures, and the review moves into the snapshot
   * at close; once closed, it is judged on the frozen figures.
   */
  async reviewVariance(ctx: RequestContext, projectId: string, periodId: string, allocationId: string, input: VarianceReviewInput) {
    const project = await this.access.get(ctx, projectId);
    const settings = await this.settings.forProject(ctx, project);
    if (!isUuid(allocationId)) throw new NotFoundException("Item not found in this period");
    const owners = await this.projects.members(ctx, projectId);
    if (!owners.some((o) => o.id === input.ownerId)) throw new BadRequestException("The owner must be a member of this project");
    return this.db.transaction(async (tx) => {
      // Locking the period serialises the review with closing it.
      const period = await this.lockPeriod(tx, ctx, projectId, periodId);
      const open = period.status === "open";
      const figures = open ? await liveFigures(tx, ctx.tenantId, projectId, periodId, period) : await snapshotFigures(tx, ctx.tenantId, periodId);
      const f = figures.find((x) => x.allocationId === allocationId);
      if (!f) throw new NotFoundException("Item not found in this period");
      if (reviewStatus(f, thresholdOf(period, settings)) !== "behind") {
        throw new BadRequestException("Only items behind target need a reason and recovery action");
      }
      // A retired reason stays valid on a row that already has it, so the action can still be edited.
      if (!settings.varianceReasons.some((r) => r.key === input.reason && (r.active || r.key === f.reason))) {
        throw new BadRequestException("Choose a variance reason from the project's list");
      }
      const info = (await this.allocationInfo(ctx, projectId, allocationId)).get(allocationId);
      const title = `${input.recoveryAction} (${info?.itemCode ?? ""} at ${[info?.locationTrail, info?.locationName].filter(Boolean).join(" › ")})`;
      let taskId = f.taskId;
      // Through TasksService, so the owner is told when the action becomes theirs (ADR 0022).
      if (taskId) {
        await this.tasks.change(tx, ctx.tenantId, taskId, { title, assigneeId: input.ownerId, dueDate: input.dueDate }, ctx.identityId);
      } else {
        const [created] = await this.tasks.create(tx, ctx.tenantId, [
          { projectId, title, assigneeId: input.ownerId, dueDate: input.dueDate, entityType: "allocation", entityId: allocationId, periodId, createdBy: ctx.identityId, managedBy: "period" },
        ]);
        taskId = created!;
      }
      if (open) {
        // An item reviewed without a stored target keeps the proposed one it was found behind against.
        await tx.execute(sql`
          insert into period_targets (period_id, allocation_id, tenant_id, target_quantity, reason, recovery_action, task_id)
          values (${periodId}, ${allocationId}, ${ctx.tenantId}, ${r4(effectiveTarget(f)).toFixed(4)}, ${input.reason}, ${input.recoveryAction}, ${taskId})
          on conflict (period_id, allocation_id) do update set reason = excluded.reason, recovery_action = excluded.recovery_action, task_id = excluded.task_id
        `);
      } else {
        await tx.execute(sql`
          update period_snapshots set reason = ${input.reason}, recovery_action = ${input.recoveryAction}, task_id = ${taskId}
          where period_id = ${periodId} and allocation_id = ${allocationId} and tenant_id = ${ctx.tenantId}
        `);
      }
      await this.audit.record(
        ctx,
        {
          action: "review_variance",
          entityType: open ? "period_target" : "period_snapshot",
          entityId: periodId,
          before: { allocationId, reason: f.reason, recoveryAction: f.recoveryAction },
          after: { allocationId, ...input, taskId },
        },
        tx,
      );
      return { allocationId, reason: input.reason, recoveryAction: input.recoveryAction, taskId };
    });
  }

  /**
   * The period report of a closed period as PDF (ADR 0017), generated from its snapshots on every request. The
   * internal version carries rates and amounts, so it needs a role that sees them; budget cost and margin appear only
   * for roles with those tags too (ADR 0019).
   */
  async report(ctx: RequestContext, projectId: string, periodId: string, version: ReportVersion) {
    if (version === "internal" && !sees(ctx.access, "contract_money")) {
      throw new ForbiddenException("Your role does not show contract rates and amounts, so the internal version is not available. Download the customer version.");
    }
    const project = await this.access.get(ctx, projectId);
    const settings = await this.settings.forProject(ctx, project);
    const period = await this.period(ctx, projectId, periodId);
    if (period.status !== "closed" || !period.closedAt) throw new ConflictException("The report is generated from the snapshot taken at close; close the period first");
    const thresholdPct = thresholdOf(period, settings);
    const [figures, activities, info, L, customer] = await Promise.all([
      snapshotFigures(this.db, ctx.tenantId, periodId),
      snapshotActivityFigures(this.db, ctx.tenantId, periodId),
      this.allocationInfo(ctx, projectId),
      projectLabels(this.db, ctx.tenantId, projectId),
      project.customerPartyId
        ? this.db.execute(sql`select name from parties where id = ${project.customerPartyId} and tenant_id = ${ctx.tenantId}`).then((r) => (r.rows[0] as { name?: string } | undefined)?.name ?? null)
        : Promise.resolve(null),
    ]);
    const items: ReportItem[] = figures
      .map((f) => {
        const a = info.get(f.allocationId);
        const where = [
          a?.locationTrail || null,
          a?.locationName ?? "",
          a?.layer ? L.label(a.layer) : null,
          a?.fromChainage != null && a?.toChainage != null ? `${formatChainage(a.fromChainage)} to ${formatChainage(a.toChainage)}` : null,
        ].filter((w): w is string => !!w);
        return {
          sortKey: [a?.fromChainage ?? 0, a?.locationOrder ?? 0, a?.itemCode ?? ""] as const,
          itemCode: a?.itemCode ?? "",
          itemName: a?.itemName ?? "",
          unit: a?.unit ?? null,
          location: where.join(" › "),
          allocated: f.allocated,
          rate: f.rate,
          budgetRate: f.budgetRate,
          plan: f.plan,
          planCumulative: f.planCumulative,
          carriedOver: carriedOver(f),
          target: effectiveTarget(f),
          achieved: f.achieved,
          cumulative: f.cumulative,
          measured: f.measured,
          status: reviewStatus(f, thresholdPct),
          reason: f.reason ? varianceReasonLabel(settings, f.reason) : null,
          recoveryAction: f.recoveryAction ?? null,
        };
      })
      .sort((x, y) => x.sortKey[0] - y.sortKey[0] || x.sortKey[1] - y.sortKey[1] || x.sortKey[2].localeCompare(y.sortKey[2], undefined, { numeric: true }))
      .map(({ sortKey: _, ...item }) => item);
    const model: PeriodReportModel = {
      projectCode: project.code,
      projectName: project.name,
      customerName: customer,
      periodTitle: periodTitle(period),
      start: period.start,
      end: period.end,
      closedAt: period.closedAt,
      thresholdPct,
      label: L.label,
      items,
      activities,
    };
    const pdf = await renderPeriodReport(model, version, ctx.access.fields);
    return { pdf, fileName: `${project.code}-period-${period.start}-to-${period.end}-${version}.pdf`.replace(/[^\w.-]+/g, "_") };
  }

  // ---------- helpers ----------

  /** Activity figures: frozen for a closed period, live (as at today until the period ends) for an open one. */
  private async activityFigures(ctx: RequestContext, projectId: string, p: PeriodRow, allocations: PeriodFigures[], settings: Settings, today: string): Promise<ActivityFigures[]> {
    if (p.status === "closed") return snapshotActivityFigures(this.db, ctx.tenantId, p.id);
    const asOf = p.end < today ? p.end : today;
    return liveActivityFigures(this.db, { tenantId: ctx.tenantId, projectId, periodId: p.id, range: p, asOf, today, calendar: scheduleCalendarOf(settings), allocations });
  }

  private toPeriod(p: { id: string; kind: string; startDate: string; endDate: string; status: string; closedAt: Date | null; behindThresholdPct: string | null }): PeriodRow {
    return {
      id: p.id,
      kind: p.kind,
      start: p.startDate,
      end: p.endDate,
      status: p.status as PeriodRow["status"],
      closedAt: p.closedAt ? new Date(p.closedAt).toISOString() : null,
      behindThresholdPct: p.behindThresholdPct === null ? null : Number(p.behindThresholdPct),
    };
  }

  private async periods(ctx: RequestContext, projectId: string): Promise<PeriodRow[]> {
    const res = await this.db.execute(sql`
      select id, kind, start_date::text as start, end_date::text as "end", status, closed_at, behind_threshold_pct from periods
      where project_id = ${projectId} and tenant_id = ${ctx.tenantId} order by start_date desc
    `);
    return (res.rows as Record<string, unknown>[]).map(toPeriodRow);
  }

  private async period(ctx: RequestContext, projectId: string, periodId: string): Promise<PeriodRow> {
    if (!isUuid(periodId)) throw new NotFoundException("Period not found");
    const p = (await this.periods(ctx, projectId)).find((x) => x.id === periodId);
    if (!p) throw new NotFoundException("Period not found");
    return p;
  }

  private async lockPeriod(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], ctx: RequestContext, projectId: string, periodId: string): Promise<PeriodRow> {
    if (!isUuid(periodId)) throw new NotFoundException("Period not found");
    const res = await tx.execute(sql`
      select id, kind, start_date::text as start, end_date::text as "end", status, closed_at, behind_threshold_pct from periods
      where id = ${periodId} and project_id = ${projectId} and tenant_id = ${ctx.tenantId} for update
    `);
    const r = res.rows[0] as Record<string, unknown> | undefined;
    if (!r) throw new NotFoundException("Period not found");
    return toPeriodRow(r);
  }

  /** Frozen figures for a closed period, live ones for an open period. */
  private figures(ctx: RequestContext, projectId: string, p: PeriodRow): Promise<PeriodFigures[]> {
    return p.status === "closed" ? snapshotFigures(this.db, ctx.tenantId, p.id) : liveFigures(this.db, ctx.tenantId, projectId, p.id, p);
  }

  /** Item and location of each allocation, with the location's place in tree order and its parents' names. */
  private async allocationInfo(ctx: RequestContext, projectId: string, allocationId?: string) {
    const [allocs, nodes] = await Promise.all([
      this.db.execute(sql`
        select a.id, a.location_node_id, a.layer, a.from_chainage, a.to_chainage, a.side, b.code, b.name, b.unit
        from allocations a join boq_items b on b.id = a.boq_item_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} ${allocationId ? sql`and a.id = ${allocationId}` : sql``}
      `),
      this.db.execute(sql`select id, parent_id, name, code, sort from location_nodes where project_id = ${projectId} and tenant_id = ${ctx.tenantId}`),
    ]);
    const tree = locationOrder(nodes.rows as { id: string; parent_id: string | null; name: string; code: string; sort: number }[]);
    return new Map(
      (allocs.rows as Record<string, unknown>[]).map((r) => {
        const loc = tree.get(String(r.location_node_id));
        return [
          String(r.id),
          {
            itemCode: String(r.code),
            itemName: String(r.name),
            unit: (r.unit as string) ?? null,
            locationName: loc?.name ?? "",
            locationTrail: loc?.trail ?? "",
            locationOrder: loc?.order ?? 0,
            layer: (r.layer as string) ?? null,
            fromChainage: r.from_chainage === null ? null : Number(r.from_chainage),
            toChainage: r.to_chainage === null ? null : Number(r.to_chainage),
            side: (r.side as string) ?? null,
          },
        ];
      }),
    );
  }

  private async tasksByIds(ctx: RequestContext, ids: string[]) {
    if (!ids.length) return [];
    return this.taskRows(ctx, sql`t.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  }

  private carriedTasks(ctx: RequestContext, projectId: string, previousPeriodId: string, before: string) {
    return this.taskRows(
      ctx,
      sql`t.project_id = ${projectId} and (t.period_id = ${previousPeriodId} or (t.status = 'open' and t.period_id in (
        select id from periods where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and start_date < ${before}
      )))`,
    );
  }

  private async taskRows(ctx: RequestContext, where: ReturnType<typeof sql>) {
    const res = await this.db.execute(sql`
      select t.id, t.title, t.status, t.due_date::text as due_date, t.entity_id, t.assignee_id, i.name as assignee_name
      from tasks t left join identities i on i.id = t.assignee_id
      where t.tenant_id = ${ctx.tenantId} and ${where}
      order by t.due_date nulls last, t.created_at
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      title: String(r.title),
      status: String(r.status),
      dueDate: (r.due_date as string) ?? null,
      allocationId: (r.entity_id as string) ?? null,
      // The owner marks their own recovery action done; others need edit on tasks (as the tasks API checks).
      assigneeId: (r.assignee_id as string) ?? null,
      assigneeName: (r.assignee_name as string) ?? null,
    }));
  }
}

/** Depth-first location order (siblings by sort, then code) and each node's parent names from the top. */
function locationOrder(nodes: { id: string; parent_id: string | null; name: string; code: string; sort: number }[]) {
  const children = new Map<string | null, typeof nodes>();
  for (const n of nodes) children.set(n.parent_id ?? null, [...(children.get(n.parent_id ?? null) ?? []), n]);
  const out = new Map<string, { name: string; trail: string; order: number }>();
  let order = 0;
  const walk = (parent: string | null, names: string[]) => {
    const kids = (children.get(parent) ?? []).sort((a, b) => Number(a.sort) - Number(b.sort) || a.code.localeCompare(b.code, undefined, { numeric: true }));
    for (const n of kids) {
      out.set(n.id, { name: n.name, trail: names.join(" › "), order: order++ });
      walk(n.id, [...names, n.name]);
    }
  };
  walk(null, []);
  return out;
}

/** "November 2026" for a calendar month, else its dates. */
function periodTitle(p: { kind: string; start: string; end: string }): string {
  const calendarMonth = p.start.endsWith("-01") && addDays(p.end, 1).endsWith("-01") && p.start.slice(0, 7) === p.end.slice(0, 7);
  if (p.kind === "month" && calendarMonth) return new Date(`${p.start}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return `${reportDate(p.start)} to ${reportDate(p.end)}`;
}

const r2 = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);
const roundActivity = (a: ActivityFigures): ActivityFigures => ({
  ...a,
  plannedPercent: r2(a.plannedPercent),
  achievedPercent: r2(a.achievedPercent),
  donePercent: r2(a.donePercent),
  measuredPercent: r2(a.measuredPercent),
});

function toPeriodRow(r: Record<string, unknown>): PeriodRow {
  return {
    id: String(r.id),
    kind: String(r.kind),
    start: String(r.start),
    end: String(r.end),
    status: r.status as PeriodRow["status"],
    closedAt: r.closed_at ? new Date(r.closed_at as string).toISOString() : null,
    behindThresholdPct: r.behind_threshold_pct === null ? null : Number(r.behind_threshold_pct),
  };
}
