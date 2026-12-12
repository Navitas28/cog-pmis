import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { CostCurve } from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { today } from "../common/dates";
import type { RequestContext } from "../common/request-context";
import { newId } from "../common/tree";
import { activities, activityAllocations, activityDependencies, allocations, baselines } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { SettingsService } from "../settings/settings.service";
import { freezeBaseline } from "./baseline";
import { type ActivityForecastRow, ScheduleForecastService } from "./forecast.service";
import { mixedFractionAt } from "./cost-loading";
import { type ParsedSchedule, readScheduleFile, type ReadScheduleOptions, type ScheduleActivity, type ScheduleIssue } from "./schedule-file";

export interface SetLinksInput {
  allocationIds: string[];
  /** Weight per allocation id, for links of this activity; links left out keep their weight (new ones weigh 1). */
  weights?: Record<string, number>;
  /** Undefined leaves the curve as it is; null follows the item category's curve. */
  costCurve?: CostCurve | null;
}

export interface ActivityRow {
  id: string;
  parentId: string | null;
  wbs: string;
  name: string;
  depth: number;
  isSummary: boolean;
  plannedStart: string | null;
  plannedFinish: string | null;
  baselineStart: string | null;
  baselineFinish: string | null;
  /** From progress on linked work; recorded on the activity when it has none (ADR 0014). */
  actualStart: string | null;
  actualFinish: string | null;
  status: ActivityForecastRow["status"];
  projectedStart: string | null;
  projectedFinish: string | null;
  slackDays: number | null;
  critical: boolean;
  delayDays: number | null;
  owner: string | null;
  predecessors: string[];
  linkCount: number;
  /** Cost loading curve set on the activity for the next baseline; null follows the item category's curve. */
  costCurve: CostCurve | null;
  /** Value of linked work (shared allocations split by link weight). */
  value: string;
  /** Planned percent done today, from the active baseline dates and frozen curves (or current dates without a baseline). */
  plannedPercent: number | null;
  /** Value-weighted percent done from linked allocations. Null when nothing is linked. */
  donePercent: number | null;
}

interface PreviewActivity extends ScheduleActivity {
  linkCount: number;
  linkedValue: number;
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** Schedule: activities imported from Excel or MS Project, links to allocations, baselines (domain model 11). */
@Injectable()
export class ScheduleService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly forecasts: ScheduleForecastService,
  ) {}

  /** Step 1 of import: read the file and show what would change, with row errors. Nothing is saved. */
  async preview(ctx: RequestContext, projectId: string, file: Buffer, opts: ReadScheduleOptions) {
    const project = await this.access.get(ctx, projectId);
    const { scheduleDateOrder: dateOrder } = await this.settings.forProject(ctx, project);
    const parsed = await this.read(file, { ...opts, dateOrder });
    const { links, issues } = await this.resolveLinks(ctx, projectId, parsed.activities);
    const allIssues = [...parsed.issues, ...issues].sort((a, b) => a.row - b.row);
    const existing = await this.db.select({ wbs: activities.wbs }).from(activities).where(and(eq(activities.projectId, projectId), eq(activities.tenantId, ctx.tenantId)));
    const existingWbs = new Set(existing.map((e) => e.wbs));
    const fileWbs = new Set(parsed.activities.map((a) => a.wbs));
    const rows: PreviewActivity[] = parsed.activities.map((a) => {
      const l = links.get(a.wbs) ?? [];
      return { ...a, linkCount: l.length, linkedValue: l.reduce((s, x) => s + x.value, 0) };
    });
    return {
      ...parsed,
      /** How numeric text dates were read, from the project's settings. */
      dateOrder,
      activities: rows,
      issues: allIssues,
      errorCount: allIssues.filter((i) => i.level === "error").length,
      warningCount: allIssues.filter((i) => i.level === "warning").length,
      newCount: parsed.activities.filter((a) => !existingWbs.has(a.wbs)).length,
      updateCount: parsed.activities.filter((a) => existingWbs.has(a.wbs)).length,
      /** Activities already in the project that the file does not mention. They are kept unchanged. */
      keptCount: [...existingWbs].filter((w) => !fileWbs.has(w)).length,
      linkCount: rows.reduce((s, a) => s + a.linkCount, 0),
    };
  }

  /**
   * Step 2: save. Activities are matched by WBS code, so a re-import updates planned dates instead of duplicating.
   * The file owns names, planned dates and dependencies; actual dates stay as recorded here (domain model 21).
   * Links to allocations are replaced only when the file has location or BOQ item columns.
   */
  async commit(ctx: RequestContext, projectId: string, file: Buffer, opts: ReadScheduleOptions & { fileName?: string }) {
    const project = await this.access.get(ctx, projectId);
    const { scheduleDateOrder: dateOrder } = await this.settings.forProject(ctx, project);
    const parsed = await this.read(file, { ...opts, dateOrder });
    const { links, issues } = await this.resolveLinks(ctx, projectId, parsed.activities);
    const errors = [...parsed.issues, ...issues].filter((i) => i.level === "error").length;
    if (errors > 0) throw new BadRequestException(`Fix the ${errors} error(s) shown in the preview before importing`);
    if (!parsed.activities.length) throw new BadRequestException("No activities found in the file");

    return this.db.transaction(async (tx) => {
      const existing = await tx.select({ id: activities.id, wbs: activities.wbs }).from(activities).where(and(eq(activities.projectId, projectId), eq(activities.tenantId, ctx.tenantId)));
      const idByWbs = new Map(existing.map((e) => [e.wbs, e.id]));
      let created = 0;
      for (const a of parsed.activities) {
        if (!idByWbs.has(a.wbs)) {
          idByWbs.set(a.wbs, newId());
          created++;
        }
      }
      const rows = parsed.activities.map((a, i) => ({
        id: idByWbs.get(a.wbs)!,
        tenantId: ctx.tenantId,
        projectId,
        parentId: a.parentWbs ? idByWbs.get(a.parentWbs)! : null,
        wbs: a.wbs,
        name: a.name,
        sort: i,
        isSummary: a.isSummary,
        plannedStart: a.start,
        plannedFinish: a.finish,
        ownerName: a.owner,
        externalId: a.externalId,
      }));
      const excluded = (col: string) => sql.raw(`excluded.${col}`);
      for (let i = 0; i < rows.length; i += 500) {
        await tx
          .insert(activities)
          .values(rows.slice(i, i + 500))
          .onConflictDoUpdate({
            target: [activities.projectId, activities.wbs],
            set: {
              parentId: excluded("parent_id"),
              name: excluded("name"),
              sort: excluded("sort"),
              isSummary: excluded("is_summary"),
              plannedStart: excluded("planned_start"),
              plannedFinish: excluded("planned_finish"),
              ownerName: excluded("owner_name"),
              externalId: excluded("external_id"),
            },
          });
      }
      const fileIds = rows.map((r) => r.id);
      await tx.delete(activityDependencies).where(and(eq(activityDependencies.tenantId, ctx.tenantId), inArray(activityDependencies.successorId, fileIds)));
      const deps = parsed.activities.flatMap((a) =>
        a.predecessors.map((p) => ({ predecessorId: idByWbs.get(p.wbs)!, successorId: idByWbs.get(a.wbs)!, kind: p.kind, lagDays: p.lagDays, tenantId: ctx.tenantId })),
      );
      // One row per pair: the first link written in the file wins when a pair is repeated.
      const uniqueDeps = [...new Map(deps.map((d) => [`${d.predecessorId}:${d.successorId}`, d])).values()];
      for (let i = 0; i < uniqueDeps.length; i += 500) await tx.insert(activityDependencies).values(uniqueDeps.slice(i, i + 500));

      let linksCreated = 0;
      if (parsed.hasLinkColumns) {
        const old = await tx
          .delete(activityAllocations)
          .where(and(eq(activityAllocations.tenantId, ctx.tenantId), inArray(activityAllocations.activityId, fileIds)))
          .returning({ activityId: activityAllocations.activityId, allocationId: activityAllocations.allocationId, weight: activityAllocations.weight });
        // Links the file keeps keep their weight (C6).
        const weightOf = new Map(old.map((o) => [`${o.activityId}:${o.allocationId}`, o.weight]));
        const linkRows = parsed.activities.flatMap((a) =>
          (links.get(a.wbs) ?? []).map((l) => {
            const activityId = idByWbs.get(a.wbs)!;
            return { activityId, allocationId: l.id, tenantId: ctx.tenantId, weight: weightOf.get(`${activityId}:${l.id}`) ?? "1" };
          }),
        );
        for (let i = 0; i < linkRows.length; i += 500) await tx.insert(activityAllocations).values(linkRows.slice(i, i + 500));
        linksCreated = linkRows.length;
      }
      const result = { created, updated: parsed.activities.length - created, dependencies: uniqueDeps.length, linksCreated, linksReplaced: parsed.hasLinkColumns };
      await this.audit.record(ctx, { action: "import", entityType: "schedule", entityId: projectId, after: { fileName: opts.fileName, format: parsed.format, ...result }, source: "import" }, tx);
      return result;
    });
  }

  /** Activities in outline order, with baseline dates, links, planned and done percent, and the forecast. */
  async list(ctx: RequestContext, projectId: string): Promise<ActivityRow[]> {
    await this.access.get(ctx, projectId);
    const [acts, base, linkRows, depRows, forecast] = await Promise.all([
      this.db.select().from(activities).where(and(eq(activities.projectId, projectId), eq(activities.tenantId, ctx.tenantId))),
      this.db.execute(sql`
        select ba.activity_id, ba.planned_start, ba.planned_finish,
               (select json_agg(json_build_object('curve', bal.cost_curve, 'value', bal.planned_value)) from baseline_allocations bal where bal.baseline_id = ba.baseline_id and bal.activity_id = ba.activity_id and bal.tenant_id = ba.tenant_id) as curves
        from baseline_activities ba join baselines b on b.id = ba.baseline_id
        where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and b.active
      `),
      this.db.execute(sql`
        select aa.activity_id,
               (a.quantity * coalesce(bi.rate, 0)) * aa.weight / sum(aa.weight) over (partition by aa.allocation_id) as value,
               (least(coalesce(pe.done, 0), a.quantity) * coalesce(bi.rate, 0)) * aa.weight / sum(aa.weight) over (partition by aa.allocation_id) as achieved
        from activity_allocations aa
        join activities act on act.id = aa.activity_id
        join allocations a on a.id = aa.allocation_id
        join boq_items bi on bi.id = a.boq_item_id
        left join (select allocation_id, sum(quantity) as done from progress_entries where project_id = ${projectId} and tenant_id = ${ctx.tenantId} group by allocation_id) pe on pe.allocation_id = a.id
        where act.project_id = ${projectId} and act.tenant_id = ${ctx.tenantId}
      `),
      this.db.execute(sql`
        select d.successor_id, p.wbs, d.kind, d.lag_days
        from activity_dependencies d join activities p on p.id = d.predecessor_id
        where p.project_id = ${projectId} and d.tenant_id = ${ctx.tenantId}
        order by p.sort
      `),
      this.forecasts.forProject(ctx, projectId),
    ]);
    const forecastOf = new Map(forecast.activities.map((f) => [f.id, f]));
    const baseOf = new Map(
      base.rows.map((r: Record<string, unknown>) => [
        String(r.activity_id),
        { start: (r.planned_start as string) ?? null, finish: (r.planned_finish as string) ?? null, curves: ((r.curves as { curve: CostCurve; value: string }[] | null) ?? []).map((c) => ({ curve: c.curve, value: Number(c.value) })) },
      ]),
    );
    const own = new Map<string, { value: number; achieved: number; links: number }>();
    for (const r of linkRows.rows as Record<string, unknown>[]) {
      const k = String(r.activity_id);
      const t = own.get(k) ?? { value: 0, achieved: 0, links: 0 };
      t.value += Number(r.value);
      t.achieved += Number(r.achieved);
      t.links++;
      own.set(k, t);
    }
    const preds = new Map<string, string[]>();
    for (const r of depRows.rows as Record<string, unknown>[]) {
      const k = String(r.successor_id);
      const lag = Number(r.lag_days);
      const kind = String(r.kind).toUpperCase();
      preds.set(k, [...(preds.get(k) ?? []), `${r.wbs}${kind === "FS" && !lag ? "" : kind}${lag ? (lag > 0 ? `+${lag}d` : `${lag}d`) : ""}`]);
    }

    const on = today();
    const children = new Map<string | null, typeof acts>();
    for (const a of acts) children.set(a.parentId, [...(children.get(a.parentId) ?? []), a]);
    const out: ActivityRow[] = [];
    // Depth-first so summaries can add up their children; rows are emitted in outline order.
    const walk = (parentId: string | null, depth: number): { value: number; achieved: number; planned: number } => {
      const sum = { value: 0, achieved: 0, planned: 0 };
      for (const a of (children.get(parentId) ?? []).sort((x, y) => x.sort - y.sort || x.wbs.localeCompare(y.wbs))) {
        const b = baseOf.get(a.id);
        const start = b?.start ?? a.plannedStart;
        const finish = b?.finish ?? a.plannedFinish;
        // Along the curves frozen in the baseline (linear for a baselined activity without value); without a baseline,
        // along the activity's own curve.
        const fraction = start && finish ? mixedFractionAt(b?.curves ?? [], start, finish, on, b ? "linear" : (a.costCurve ?? "linear")) : 0;
        const f = forecastOf.get(a.id)!;
        const index = out.length;
        out.push({} as ActivityRow);
        const kids = walk(a.id, depth + 1);
        const mine = own.get(a.id);
        const value = (mine?.value ?? 0) + kids.value;
        const achieved = (mine?.achieved ?? 0) + kids.achieved;
        const planned = (mine ? mine.value * fraction : 0) + kids.planned;
        sum.value += value;
        sum.achieved += achieved;
        sum.planned += planned;
        out[index] = {
          id: a.id,
          parentId: a.parentId,
          wbs: a.wbs,
          name: a.name,
          depth,
          isSummary: a.isSummary,
          plannedStart: a.plannedStart,
          plannedFinish: a.plannedFinish,
          baselineStart: b?.start ?? null,
          baselineFinish: b?.finish ?? null,
          actualStart: f.actualStart,
          actualFinish: f.actualFinish,
          status: f.status,
          projectedStart: f.projectedStart,
          projectedFinish: f.projectedFinish,
          slackDays: f.slackDays,
          critical: f.critical,
          delayDays: f.delayDays,
          owner: a.ownerName,
          predecessors: preds.get(a.id) ?? [],
          linkCount: mine?.links ?? 0,
          costCurve: a.costCurve ?? null,
          value: value.toFixed(2),
          // Without linked value, fall back to time: planned share of the activity's own dates.
          plannedPercent: value > 0 ? round((planned / value) * 100) : start && finish ? round(fraction * 100) : null,
          donePercent: value > 0 ? round((achieved / value) * 100) : null,
        };
      }
      return sum;
    };
    walk(null, 0);
    return out;
  }

  /**
   * The allocations an activity is linked to with each link's weight, the activity's curve, and for every allocation of
   * the project linked to other activities their number and total weight, so a share can be shown before saving.
   */
  async links(ctx: RequestContext, projectId: string, activityId: string) {
    await this.access.get(ctx, projectId);
    const act = await this.db.query.activities.findFirst({ where: and(eq(activities.id, activityId), eq(activities.projectId, projectId), eq(activities.tenantId, ctx.tenantId)), columns: { costCurve: true } });
    if (!act) throw new NotFoundException("Activity not found");
    const res = await this.db.execute(sql`
      select aa.allocation_id, aa.activity_id = ${activityId} as own, aa.weight
      from activity_allocations aa join activities act on act.id = aa.activity_id
      where act.project_id = ${projectId} and aa.tenant_id = ${ctx.tenantId}
    `);
    const links: { allocationId: string; weight: number }[] = [];
    const elsewhere: Record<string, { activities: number; weight: number }> = {};
    for (const r of res.rows as Record<string, unknown>[]) {
      const id = String(r.allocation_id);
      if (r.own) links.push({ allocationId: id, weight: Number(r.weight) });
      else {
        const e = (elsewhere[id] ??= { activities: 0, weight: 0 });
        e.activities++;
        e.weight += Number(r.weight);
      }
    }
    return { allocationIds: links.map((l) => l.allocationId), costCurve: act.costCurve ?? null, links, elsewhere };
  }

  /**
   * Replaces the allocations an activity is linked to, and optionally the weight of its links and its cost loading
   * curve (C6). Links kept keep their weight unless a new one is given; new links weigh 1. Changes reach the plan at
   * the next baseline freeze.
   */
  async setLinks(ctx: RequestContext, projectId: string, activityId: string, input: SetLinksInput) {
    await this.access.get(ctx, projectId);
    const act = await this.db.query.activities.findFirst({ where: and(eq(activities.id, activityId), eq(activities.projectId, projectId), eq(activities.tenantId, ctx.tenantId)) });
    if (!act) throw new NotFoundException("Activity not found");
    const ids = [...new Set(input.allocationIds)];
    if (act.isSummary && ids.length) throw new BadRequestException("Link the activities under this summary instead");
    const weights = input.weights ?? {};
    if (Object.keys(weights).some((id) => !ids.includes(id))) throw new BadRequestException("Weights can only be given for linked allocations");
    if (ids.length) {
      const found = await this.db.select({ id: allocations.id }).from(allocations).where(and(eq(allocations.projectId, projectId), eq(allocations.tenantId, ctx.tenantId), inArray(allocations.id, ids)));
      if (found.length !== ids.length) throw new BadRequestException("Some allocations do not belong to this project");
    }
    await this.db.transaction(async (tx) => {
      const before = await tx
        .select({ id: activityAllocations.allocationId, weight: activityAllocations.weight })
        .from(activityAllocations)
        .where(and(eq(activityAllocations.activityId, activityId), eq(activityAllocations.tenantId, ctx.tenantId)));
      const kept = new Map(before.map((b) => [b.id, b.weight]));
      const after = ids.map((allocationId) => ({ allocationId, weight: weights[allocationId] !== undefined ? String(weights[allocationId]) : (kept.get(allocationId) ?? "1") }));
      await tx.delete(activityAllocations).where(and(eq(activityAllocations.activityId, activityId), eq(activityAllocations.tenantId, ctx.tenantId)));
      if (after.length) await tx.insert(activityAllocations).values(after.map((l) => ({ activityId, allocationId: l.allocationId, weight: l.weight, tenantId: ctx.tenantId })));
      if (input.costCurve !== undefined && input.costCurve !== act.costCurve) {
        await tx.update(activities).set({ costCurve: input.costCurve }).where(and(eq(activities.id, activityId), eq(activities.tenantId, ctx.tenantId)));
      }
      await this.audit.record(
        ctx,
        {
          action: "link",
          entityType: "activity",
          entityId: activityId,
          before: { links: before.map((b) => ({ allocationId: b.id, weight: Number(b.weight) })), costCurve: act.costCurve },
          after: { links: after.map((l) => ({ allocationId: l.allocationId, weight: Number(l.weight) })), costCurve: input.costCurve === undefined ? act.costCurve : input.costCurve },
        },
        tx,
      );
    });
    return { linkCount: ids.length };
  }

  async baselines(ctx: RequestContext, projectId: string) {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select b.id, b.name, b.active, b.frozen_at, i.name as frozen_by,
             coalesce((select sum(planned_value) from baseline_activities ba where ba.baseline_id = b.id), 0)::text as planned_value,
             (select min(planned_start) from baseline_activities ba where ba.baseline_id = b.id) as start,
             (select max(planned_finish) from baseline_activities ba where ba.baseline_id = b.id) as finish
      from baselines b left join identities i on i.id = b.frozen_by
      where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId}
      order by b.frozen_at desc
    `);
    return res.rows.map((r: Record<string, unknown>) => ({
      id: String(r.id),
      name: String(r.name),
      active: Boolean(r.active),
      frozenAt: new Date(r.frozen_at as string).toISOString(),
      frozenBy: (r.frozen_by as string) ?? null,
      plannedValue: String(r.planned_value),
      start: (r.start as string) ?? null,
      finish: (r.finish as string) ?? null,
    }));
  }

  /** Freezes the current schedule as the new active baseline. Earlier baselines are kept for comparison. */
  async freeze(ctx: RequestContext, projectId: string, name?: string) {
    const project = await this.access.get(ctx, projectId);
    const settings = await this.settings.forProject(ctx, project);
    const check = await this.db.execute(sql`
      select count(*) filter (where not is_summary)::int as n,
             count(*) filter (where not is_summary and (planned_start is null or planned_finish is null))::int as undated
      from activities where project_id = ${projectId} and tenant_id = ${ctx.tenantId}
    `);
    if (!Number(check.rows[0]?.n)) throw new BadRequestException("Import or add a schedule before freezing a baseline");
    if (Number(check.rows[0]?.undated)) throw new BadRequestException(`${check.rows[0]?.undated} activities have no planned dates`);
    const trimmed = name?.trim();
    if (trimmed) {
      const dup = await this.db.select({ id: baselines.id }).from(baselines).where(and(eq(baselines.projectId, projectId), eq(baselines.tenantId, ctx.tenantId), eq(baselines.name, trimmed)));
      if (dup.length) throw new ConflictException(`A baseline named "${trimmed}" already exists`);
    }
    return this.db.transaction(async (tx) => {
      const b = await freezeBaseline(tx, ctx.tenantId, projectId, ctx.identityId, trimmed || undefined, settings.costCurvesByCategory);
      const totals = await tx.execute(sql`select coalesce(sum(planned_value), 0)::text as v, count(*) filter (where planned_value = 0)::int as zero from baseline_activities ba join activities a on a.id = ba.activity_id where ba.baseline_id = ${b.id} and ba.tenant_id = ${ctx.tenantId} and not a.is_summary`);
      const result = { id: b.id, name: b.name, plannedValue: String(totals.rows[0]?.v ?? "0"), activitiesWithoutValue: Number(totals.rows[0]?.zero ?? 0) };
      await this.audit.record(ctx, { action: "freeze", entityType: "baseline", entityId: b.id, after: result }, tx);
      return result;
    });
  }

  private async read(file: Buffer, opts: ReadScheduleOptions): Promise<ParsedSchedule> {
    try {
      return await readScheduleFile(file, opts);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : "Could not read the file");
    }
  }

  /**
   * Resolves each activity's location and BOQ item references to allocations.
   * Location: a location code, or a name path such as "Parent > Child" (matched from the end); covers its subtree.
   * BOQ items: item codes; a parent code covers its sub-items. With both, the allocations of those items in that place.
   */
  private async resolveLinks(ctx: RequestContext, projectId: string, acts: ScheduleActivity[]) {
    const links = new Map<string, { id: string; value: number }[]>();
    const issues: ScheduleIssue[] = [];
    const wanted = acts.filter((a) => a.location || a.itemCodes.length);
    if (!wanted.length) return { links, issues };
    const [nodes, items, allocs] = await Promise.all([
      this.db.execute(sql`select id, parent_id, code, name, path::text as path from location_nodes where project_id = ${projectId} and tenant_id = ${ctx.tenantId}`),
      this.db.execute(sql`select id, code, path::text as path from boq_items where project_id = ${projectId} and tenant_id = ${ctx.tenantId}`),
      this.db.execute(sql`
        select a.id, a.quantity * coalesce(b.rate, 0) as value, n.path::text as node_path, b.path::text as item_path
        from allocations a join location_nodes n on n.id = a.location_node_id join boq_items b on b.id = a.boq_item_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
      `),
    ]);
    const nodeRows = nodes.rows as { id: string; parent_id: string | null; code: string; name: string; path: string }[];
    const nodeById = new Map(nodeRows.map((n) => [n.id, n]));
    const key = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
    const chain = (n: (typeof nodeRows)[number]) => {
      const names: string[] = [];
      for (let c: (typeof nodeRows)[number] | undefined = n; c; c = c.parent_id ? nodeById.get(c.parent_id) : undefined) names.unshift(key(c.name));
      return names;
    };
    const chains = nodeRows.map((n) => ({ node: n, names: chain(n) }));
    const itemByCode = new Map((items.rows as { id: string; code: string; path: string }[]).map((i) => [key(i.code), i]));
    const under = (path: string, root: string) => path === root || path.startsWith(`${root}.`);

    for (const a of wanted) {
      let nodePath: string | null = null;
      if (a.location) {
        const byCode = nodeRows.filter((n) => key(n.code) === key(a.location!));
        const parts = a.location.split(/\s*[>/]\s*/).map(key).filter(Boolean);
        const matches = byCode.length ? byCode : chains.filter((c) => parts.length <= c.names.length && parts.every((p, i) => c.names[c.names.length - parts.length + i] === p)).map((c) => c.node);
        if (!matches.length) {
          issues.push({ row: a.row, level: "error", message: `Location "${a.location}" not found. Use a location code or a name path such as "Parent > Child".` });
          continue;
        }
        if (matches.length > 1) {
          issues.push({ row: a.row, level: "error", message: `Location "${a.location}" matches ${matches.length} locations. Use its code or a longer path.` });
          continue;
        }
        nodePath = matches[0]!.path;
      }
      const itemPaths: string[] = [];
      const unknown = a.itemCodes.filter((c) => !itemByCode.has(key(c)));
      if (unknown.length) {
        issues.push({ row: a.row, level: "error", message: `BOQ item ${unknown.join(", ")} not found` });
        continue;
      }
      for (const c of a.itemCodes) itemPaths.push(itemByCode.get(key(c))!.path);
      const found = (allocs.rows as { id: string; value: string; node_path: string; item_path: string }[]).filter(
        (r) => (!nodePath || under(r.node_path, nodePath)) && (!itemPaths.length || itemPaths.some((p) => under(r.item_path, p))),
      );
      if (!found.length) {
        const what = [a.itemCodes.length ? `item ${a.itemCodes.join(", ")}` : null, a.location ? `at ${a.location}` : null].filter(Boolean).join(" ");
        issues.push({ row: a.row, level: "warning", message: `Nothing of ${what} is assigned to locations yet, so activity ${a.wbs} has no value` });
      }
      links.set(a.wbs, found.map((r) => ({ id: r.id, value: Number(r.value) })));
    }
    return { links, issues };
  }
}
