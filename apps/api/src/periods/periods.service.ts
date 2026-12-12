import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type PeriodOpenInput, type PeriodTargetsInput, type Settings, type VarianceReviewInput } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { tasks } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { ProjectsService } from "../projects/projects.service";
import { SettingsService } from "../settings/settings.service";
import { addDays, isBehind, nextPeriod, type PeriodRange, periodContaining } from "./period-math";
import { closePeriod, liveFigures, openPeriod, type PeriodFigures, periodTotals, snapshotFigures } from "./periods";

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

/** Figures of a period; closed periods also carry the review recorded on each row. */
type Figures = PeriodFigures & { reason?: string | null; recoveryAction?: string | null; taskId?: string | null };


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
    const taskIds = figures.map((f) => f.taskId).filter((x): x is string => !!x);
    const taskById = new Map((await this.tasksByIds(ctx, taskIds)).map((t) => [t.id, t]));
    const rows = figures
      .filter((f) => f.plan > EPS || (f.target ?? 0) > EPS || Math.abs(f.achieved) > EPS || f.reason)
      .map((f) => {
        const a = info.get(f.allocationId);
        return {
          allocationId: f.allocationId,
          itemCode: a?.itemCode ?? "",
          itemName: a?.itemName ?? "",
          unit: a?.unit ?? null,
          locationName: a?.locationName ?? "",
          /** Names of the location's parents below the top level, for example "Tower 1". */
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
          target: f.target === null ? null : r4(f.target),
          achieved: r4(f.achieved),
          cumulative: r4(f.cumulative),
          aiPercent: f.aiPercent,
          variance: f.target === null ? null : r4(f.achieved - f.target),
          behind: isBehind(f, thresholdPct),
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
      period: { ...period, summary: periodTotals(rows, thresholdPct) },
      thresholdPct,
      /** Every variance reason, retired ones included so past reviews keep their label. Only active ones can be chosen. */
      reasons: settings.varianceReasons,
      rows,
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
      if (period.end >= today) throw new ConflictException(`This period ends on ${period.end}; it can be closed from ${addDays(period.end, 1)}`);
      const behindThresholdPct = settings.periodBehindThresholdPct;
      const { snapshots } = await closePeriod(tx, { tenantId: ctx.tenantId, projectId, periodId, range: period, actorId: ctx.identityId, behindThresholdPct });
      await this.audit.record(ctx, { action: "close_period", entityType: "period", entityId: periodId, after: { snapshots, behindThresholdPct } }, tx);
      return { id: periodId, status: "closed", snapshots };
    });
  }

  /** Reason and recovery action for an item behind target in a closed period. The action becomes a task for its owner. */
  async reviewVariance(ctx: RequestContext, projectId: string, periodId: string, allocationId: string, input: VarianceReviewInput) {
    const project = await this.access.get(ctx, projectId);
    const settings = await this.settings.forProject(ctx, project);
    if (!isUuid(allocationId)) throw new NotFoundException("Item not found in this period");
    const owners = await this.projects.members(ctx, projectId);
    if (!owners.some((o) => o.id === input.ownerId)) throw new BadRequestException("The owner must be a member of this project");
    return this.db.transaction(async (tx) => {
      const period = await this.lockPeriod(tx, ctx, projectId, periodId);
      if (period.status !== "closed") throw new ConflictException("Variances are reviewed after the period is closed");
      const snap = (
        await tx.execute(sql`select * from period_snapshots where period_id = ${periodId} and allocation_id = ${allocationId} and tenant_id = ${ctx.tenantId} for update`)
      ).rows[0] as Record<string, unknown> | undefined;
      if (!snap) throw new NotFoundException("Item not found in this period");
      if (!isBehind({ target: snap.target_quantity === null ? null : Number(snap.target_quantity), achieved: Number(snap.achieved_quantity) }, thresholdOf(period, settings))) {
        throw new BadRequestException("Only items behind target need a reason and recovery action");
      }
      // A retired reason stays valid on a row that already has it, so the action can still be edited.
      if (!settings.varianceReasons.some((r) => r.key === input.reason && (r.active || r.key === snap.reason))) {
        throw new BadRequestException("Choose a variance reason from the project's list");
      }
      const info = (await this.allocationInfo(ctx, projectId, allocationId)).get(allocationId);
      const title = `${input.recoveryAction} (${info?.itemCode ?? ""} at ${info?.locationName ?? ""})`;
      let taskId = (snap.task_id as string) ?? null;
      if (taskId) {
        await tx.update(tasks).set({ title, assigneeId: input.ownerId, dueDate: input.dueDate }).where(sql`id = ${taskId} and tenant_id = ${ctx.tenantId}`);
      } else {
        const [t] = await tx
          .insert(tasks)
          .values({ tenantId: ctx.tenantId, projectId, title, assigneeId: input.ownerId, dueDate: input.dueDate, entityType: "allocation", entityId: allocationId, periodId, createdBy: ctx.identityId })
          .returning({ id: tasks.id });
        taskId = t!.id;
      }
      await tx.execute(sql`
        update period_snapshots set reason = ${input.reason}, recovery_action = ${input.recoveryAction}, task_id = ${taskId}
        where period_id = ${periodId} and allocation_id = ${allocationId} and tenant_id = ${ctx.tenantId}
      `);
      await this.audit.record(
        ctx,
        { action: "review_variance", entityType: "period_snapshot", entityId: periodId, before: { allocationId, reason: snap.reason, recoveryAction: snap.recovery_action }, after: { allocationId, ...input, taskId } },
        tx,
      );
      return { allocationId, reason: input.reason, recoveryAction: input.recoveryAction, taskId };
    });
  }

  // ---------- helpers ----------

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
  private figures(ctx: RequestContext, projectId: string, p: PeriodRow): Promise<Figures[]> {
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
      select t.id, t.title, t.status, t.due_date::text as due_date, t.entity_id, i.name as assignee_name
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
      assigneeName: (r.assignee_name as string) ?? null,
    }));
  }
}

/** Depth-first location order (siblings by sort, then code) and each node's parent names below the top level. */
function locationOrder(nodes: { id: string; parent_id: string | null; name: string; code: string; sort: number }[]) {
  const children = new Map<string | null, typeof nodes>();
  for (const n of nodes) children.set(n.parent_id ?? null, [...(children.get(n.parent_id ?? null) ?? []), n]);
  const out = new Map<string, { name: string; trail: string; order: number }>();
  let order = 0;
  const walk = (parent: string | null, names: string[]) => {
    const kids = (children.get(parent) ?? []).sort((a, b) => Number(a.sort) - Number(b.sort) || a.code.localeCompare(b.code, undefined, { numeric: true }));
    for (const n of kids) {
      out.set(n.id, { name: n.name, trail: names.slice(1).join(" › "), order: order++ });
      walk(n.id, [...names, n.name]);
    }
  };
  walk(null, []);
  return out;
}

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
