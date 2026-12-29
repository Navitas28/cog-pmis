import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type activityDatesInput, type CostCurve, type DateSpan, type GapRuleKey, inSentence } from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { activities, activityAllocations, type ActivitySourceFields, allocations, baselines } from "../db/schema";
import { GapsService } from "../gaps/gaps.service";
import { importLock } from "../imports/sql";
import { ProjectAccessService } from "../projects/project-access.service";
import { SettingsService } from "../settings/settings.service";
import { freezeBaseline } from "./baseline";
import { type ActivityForecastRow, ScheduleForecastService } from "./forecast.service";
import { activityCode, compareWbs, type Predecessor, predecessorList } from "./activity-rows";
import { mixedFractionAt } from "./cost-loading";
import { summarySpans } from "./summary-spans";
import { pendingLinkedWork } from "./pending-links";
import type { DependencyKind } from "./schedule-calc";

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
  /** The business key imports match by (ADR 0021). */
  wbs: string;
  /** The code people see (activityCode): the WBS, or a P6 WBS summary's WBS code. */
  code: string;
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
  /**
   * What plannedPercent weighs: `value` of linked work, or `time` (the share of the activity's dates gone by) when it
   * has no linked value. Null without a planned percent. The project's planned percent is always by value.
   */
  plannedBasis: "value" | "time" | null;
  /** The code of the predecessor whose link pushed this work later than its plan and the data date; null when none did. */
  pushedBy: string | null;
  /** Value-weighted percent done from linked allocations. Null when nothing is linked. */
  donePercent: number | null;
  /** The gap rules that count this activity (ADR 0026): activity_pending_link, the schedule page's fix-link filter. */
  gaps: GapRuleKey[];
  /** From the schedule file it was imported from (ADR 0025): the P6 Activity ID, the task's id in the file (MS Project UID, P6 task_id), its activity codes and UDFs. */
  sourceActivityId: string | null;
  externalId: string | null;
  sourceFields: ActivitySourceFields | null;
  /** The location and BOQ items it is meant for, as imported; while they have no allocation it has pending linked work. */
  linkLocation: string | null;
  linkItems: string | null;
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Schedule: activities (imported through the import engine by ActivityImportAdapter), links to allocations and
 * baselines (domain model 11).
 */
@Injectable()
export class ScheduleService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly forecasts: ScheduleForecastService,
    private readonly gaps: GapsService,
  ) {}

  /** Activities in outline order, with baseline dates, links, planned and done percent, and the forecast. */
  async list(ctx: RequestContext, projectId: string): Promise<ActivityRow[]> {
    const project = await this.access.get(ctx, projectId);
    const [acts, base, linkRows, depRows, forecast, pendingRows] = await Promise.all([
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
      `),
      this.forecasts.forProject(ctx, projectId),
      // The activities the pending linked work gap counts, with the rule's own predicate.
      this.db.execute(sql`select a.id from activities a where a.tenant_id = ${ctx.tenantId} and a.project_id = ${projectId} and ${pendingLinkedWork("a")}`),
    ]);
    const pending = new Set(pendingRows.rows.map((r: Record<string, unknown>) => String(r.id)));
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
    const links = new Map<string, Predecessor[]>();
    for (const r of depRows.rows as Record<string, unknown>[]) {
      const k = String(r.successor_id);
      links.set(k, [...(links.get(k) ?? []), { wbs: String(r.wbs), kind: r.kind as DependencyKind, lagDays: Number(r.lag_days) }]);
    }
    const preds = new Map([...links].map(([k, l]) => [k, predecessorList(l)]));

    const codeOf = new Map(acts.map((a) => [a.id, activityCode(a)]));
    const on = todayIn(project.timezone);
    const children = new Map<string | null, typeof acts>();
    for (const a of acts) children.set(a.parentId, [...(children.get(a.parentId) ?? []), a]);
    const out: ActivityRow[] = [];
    // Depth-first so summaries can add up their children; rows are emitted in outline order.
    const walk = (parentId: string | null, depth: number): { value: number; achieved: number; planned: number } => {
      const sum = { value: 0, achieved: 0, planned: 0 };
      for (const a of (children.get(parentId) ?? []).sort((x, y) => compareWbs(x.wbs, y.wbs))) {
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
          code: activityCode(a),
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
          plannedBasis: value > 0 ? "value" : start && finish ? "time" : null,
          pushedBy: f.drivenById ? (codeOf.get(f.drivenById) ?? null) : null,
          donePercent: value > 0 ? round((achieved / value) * 100) : null,
          gaps: pending.has(a.id) ? ["activity_pending_link"] : [],
          sourceActivityId: a.sourceActivityId ?? null,
          externalId: a.externalId ?? null,
          sourceFields: a.sourceFields ?? null,
          linkLocation: a.linkLocation ?? null,
          linkItems: a.linkItems ?? null,
        };
      }
      return sum;
    };
    walk(null, 0);
    return out;
  }

  private async noActivity(ctx: RequestContext, projectId: string) {
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    return new NotFoundException(`${label("activity", "one")} not found`);
  }

  /**
   * The allocations an activity is linked to with each link's weight, the activity's curve, and for every allocation of
   * the project linked to other activities their number and total weight, so a share can be shown before saving.
   */
  async links(ctx: RequestContext, projectId: string, activityId: string) {
    await this.access.get(ctx, projectId);
    const act = await this.db.query.activities.findFirst({ where: and(eq(activities.id, activityId), eq(activities.projectId, projectId), eq(activities.tenantId, ctx.tenantId)), columns: { costCurve: true } });
    if (!act) throw await this.noActivity(ctx, projectId);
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
    if (!act) throw await this.noActivity(ctx, projectId);
    const ids = [...new Set(input.allocationIds)];
    if (act.isSummary && ids.length) {
      const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
      throw new BadRequestException(`Link the ${inSentence(label("activity", "many"))} under this group instead`);
    }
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

  /**
   * Changes the planned dates of activities (domain model 11). Summaries have none of their own: they are worked out
   * again from the activities under them. All or nothing, one audit entry per activity changed. Baselines keep the
   * dates they were frozen with, and a later import of a schedule file writes its own dates over these.
   */
  async setDates(ctx: RequestContext, projectId: string, input: z.output<typeof activityDatesInput>) {
    await this.access.get(ctx, projectId);
    const wanted = new Map<string, DateSpan>(input.dates.flatMap((d) => d.activityIds.map((id) => [id, { start: d.start, finish: d.finish }] as const)));
    return this.db.transaction(async (tx) => {
      // Not while an import or a revert rewrites the same schedule.
      await tx.execute(importLock(ctx.tenantId, projectId, "activity"));
      const all = await tx
        .select({ id: activities.id, parentId: activities.parentId, isSummary: activities.isSummary, start: activities.plannedStart, finish: activities.plannedFinish })
        .from(activities)
        .where(and(eq(activities.projectId, projectId), eq(activities.tenantId, ctx.tenantId)));
      const byId = new Map(all.map((a) => [a.id, a]));
      for (const id of wanted.keys()) {
        const a = byId.get(id);
        if (!a) throw await this.noActivity(ctx, projectId);
        if (a.isSummary) {
          const { label } = await projectLabels(tx, ctx.tenantId, projectId);
          throw new BadRequestException(`Change the dates of the ${inSentence(label("activity", "many"))} under this group instead`);
        }
      }
      const changed = [...wanted].filter(([id, d]) => byId.get(id)!.start !== d.start || byId.get(id)!.finish !== d.finish);
      if (!changed.length) return { updated: 0 };
      const next = summarySpans(all.map((a) => ({ ...a, ...wanted.get(a.id) })));
      const moved = all.filter((a) => next.get(a.id)!.start !== a.start || next.get(a.id)!.finish !== a.finish);
      for (let i = 0; i < moved.length; i += 500) {
        const values = sql.join(moved.slice(i, i + 500).map((a) => sql`(${a.id}::uuid, ${next.get(a.id)!.start}::date, ${next.get(a.id)!.finish}::date)`), sql`, `);
        await tx.execute(sql`
          update activities a set planned_start = v.planned_start, planned_finish = v.planned_finish
          from (values ${values}) as v(id, planned_start, planned_finish)
          where a.id = v.id and a.tenant_id = ${ctx.tenantId} and a.project_id = ${projectId}
        `);
      }
      for (const [id, d] of changed) {
        const a = byId.get(id)!;
        await this.audit.record(ctx, { action: "update", entityType: "activity", entityId: id, before: { plannedStart: a.start, plannedFinish: a.finish }, after: { plannedStart: d.start, plannedFinish: d.finish } }, tx);
      }
      return { updated: changed.length };
    });
  }

  async baselines(ctx: RequestContext, projectId: string) {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select b.id, b.name, b.active, b.frozen_at, i.name as frozen_by,
             coalesce((select sum(planned_value) from baseline_activities ba where ba.baseline_id = b.id and ba.tenant_id = b.tenant_id), 0)::text as planned_value,
             (select min(planned_start) from baseline_activities ba where ba.baseline_id = b.id and ba.tenant_id = b.tenant_id) as start,
             (select max(planned_finish) from baseline_activities ba where ba.baseline_id = b.id and ba.tenant_id = b.tenant_id) as finish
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

  /**
   * Saves a baseline: freezes the current schedule as the new active baseline. Earlier baselines are kept for
   * comparison. A hard stop (ADR 0026): refused while an item has no rate, because the baseline's cost loading would
   * plan that work at zero.
   */
  async freeze(ctx: RequestContext, projectId: string, name?: string) {
    await this.gaps.require(ctx, projectId, "baseline_save");
    return this.saveBaseline(ctx, projectId, name);
  }

  /**
   * Baseline 1 of a project import (ADR 0026): freezes the imported schedule with no data gap guard. It is the import's
   * own step, not the guarded "save baseline" action: the imported BOQ has no rates yet, so this baseline freezes dates
   * and no cost loading; once rates and quantities are in, the project manager saves a new baseline through freeze.
   * Only the project import calls this; every screen and API path saves through freeze.
   * `dates` are the file's own baseline dates by activity id: those activities are frozen with them instead of their
   * planned dates (a date left null keeps the planned one), so baseline 1 holds the baseline the file was planned to.
   */
  async freezeImportBaseline(ctx: RequestContext, projectId: string, opts: { name?: string; dates?: ReadonlyMap<string, { start: string | null; finish: string | null }> } = {}) {
    return this.saveBaseline(ctx, projectId, opts.name, opts.dates);
  }

  private async saveBaseline(ctx: RequestContext, projectId: string, name?: string, dates?: ReadonlyMap<string, { start: string | null; finish: string | null }>) {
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
      // Not while an import removes activities it found in no baseline (ADR 0047).
      await tx.execute(importLock(ctx.tenantId, projectId, "activity"));
      const b = await freezeBaseline(tx, ctx.tenantId, projectId, ctx.identityId, trimmed || undefined, settings.costCurvesByCategory);
      if (dates?.size) {
        const ids = [...dates.keys()];
        await tx.execute(sql`
          update baseline_activities ba
          set planned_start = coalesce(d.start, ba.planned_start), planned_finish = coalesce(d.finish, ba.planned_finish)
          from unnest(${`{${ids.join(",")}}`}::uuid[], ${`{${ids.map((i) => dates.get(i)!.start ?? "NULL").join(",")}}`}::date[], ${`{${ids.map((i) => dates.get(i)!.finish ?? "NULL").join(",")}}`}::date[]) as d(activity_id, start, finish)
          where ba.baseline_id = ${b.id} and ba.tenant_id = ${ctx.tenantId} and ba.activity_id = d.activity_id
        `);
      }
      const totals = await tx.execute(sql`select coalesce(sum(planned_value), 0)::text as v, count(*) filter (where planned_value = 0)::int as zero from baseline_activities ba join activities a on a.id = ba.activity_id where ba.baseline_id = ${b.id} and ba.tenant_id = ${ctx.tenantId} and not a.is_summary`);
      const result = { id: b.id, name: b.name, plannedValue: String(totals.rows[0]?.v ?? "0"), activitiesWithoutValue: Number(totals.rows[0]?.zero ?? 0) };
      await this.audit.record(ctx, { action: "freeze", entityType: "baseline", entityId: b.id, after: result }, tx);
      return result;
    });
  }
}
