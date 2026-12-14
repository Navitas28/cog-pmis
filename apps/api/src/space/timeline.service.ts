import { Injectable } from "@nestjs/common";
import { getPack, type Side, type SpaceTimeline, type TimelineAi, type TimelineFrame } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import type { RequestContext } from "../common/request-context";
import { latestAiEstimates } from "../observations/ai-estimate";
import { loadProgressHistory, progressAsOf } from "../progress/as-of";
import { loadActiveBaselinePlan, plannedValueByAllocation, rollUpProgress, type ValuedAllocation } from "../progress/node-progress";
import { ProjectAccessService } from "../projects/project-access.service";
import { frameDates, type LayerAllocation, laneCoverage } from "./timeline-frames";

type Row = Record<string, unknown>;

/**
 * The model timeline (ADR 0027): a frame at each month end from the first planned or recorded date to the later of
 * today and the plan finish, plus today. A frame equals progress/locations?asOf and progress/linear?asOf for its date.
 *
 * - Frame dates: the first date is the earlier of the active baseline's first planned start and the first date of work
 *   recorded; the plan finish is the active baseline's last planned finish; today is in the project's timezone. A
 *   project with neither a plan nor progress has one frame, today (every percent null).
 * - Nodes: every location node, value-weighted with `rollUpProgress` exactly as progress/locations?asOf.
 * - Lanes (verticals with layers, such as roads): every pack layer (and any other layer allocated) on each lane.
 *   Covered stretches replay range entries by the frame date in recorded order, clipped to each allocation (as
 *   progress/linear?asOf). Planned stretches lay each allocation's planned share by the frame date (planned value over
 *   allocated value, as the roll-up reads it) from its from-chainage on each lane of its side. Allocations without a
 *   layer or chainage range have no lane (progress/linear draws a layer-less ranged allocation, such as a structure,
 *   but the timeline's lanes are per layer). An allocation with no value (zero rate) has no planned stretch, as it
 *   adds nothing to planned percent either. Both are merged per layer and lane.
 * - AI: the latest figures per node once (not replayed, shortcut 105), as progress/locations gives them.
 *
 * Everything is loaded once (progress history, allocations, plan) and the frames are computed in memory.
 */
@Injectable()
export class SpaceTimelineService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
  ) {}

  /** GET /projects/:id/space/timeline. */
  async get(ctx: RequestContext, projectId: string): Promise<SpaceTimeline> {
    const project = await this.access.get(ctx, projectId);
    const today = todayIn(project.timezone);
    const [nodeRes, allocRes, span, history, plan, aiEstimates] = await Promise.all([
      this.db.execute(sql`
        select id, parent_id from location_nodes where project_id = ${projectId} and tenant_id = ${ctx.tenantId}
        order by from_chainage nulls first, sort, code
      `),
      this.db.execute(sql`
        select a.id, a.location_node_id, a.quantity, coalesce(b.rate, 0) as rate, a.quantity * coalesce(b.rate, 0) as value,
               a.layer, a.from_chainage, a.to_chainage, a.side
        from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
      `),
      // The plan's span over all its activities, whether or not they carry linked value.
      this.db.execute(sql`
        select to_char(min(ba.planned_start), 'YYYY-MM-DD') as first, to_char(max(ba.planned_finish), 'YYYY-MM-DD') as last
        from baseline_activities ba join baselines b on b.id = ba.baseline_id and b.tenant_id = ba.tenant_id
        where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and b.active
      `),
      loadProgressHistory(this.db, ctx.tenantId, projectId),
      loadActiveBaselinePlan(this.db, ctx.tenantId, projectId),
      latestAiEstimates(this.db, ctx.tenantId, projectId),
    ]);

    const nodes = (nodeRes.rows as Row[]).map((n) => ({ id: String(n.id), parentId: (n.parent_id as string) ?? null }));
    const allocs = (allocRes.rows as Row[]).map((a) => ({
      id: String(a.id),
      locationNodeId: String(a.location_node_id),
      quantity: Number(a.quantity),
      rate: Number(a.rate),
      value: Number(a.value),
      layer: (a.layer as string) ?? null,
      from: a.from_chainage === null ? null : Number(a.from_chainage),
      to: a.to_chainage === null ? null : Number(a.to_chainage),
      side: (a.side as Side | null) ?? null,
    }));
    const valueOf = new Map(allocs.map((a) => [a.id, a.value]));
    const hasPlan = plan.length > 0;

    const firstWork = history.reduce<string | null>((min, e) => (min === null || e.workDate < min ? e.workDate : min), null);
    const baseline = span.rows[0] as { first: string | null; last: string | null } | undefined;
    const first = [firstWork, baseline?.first ?? null].filter((d): d is string => d !== null).sort()[0] ?? null;
    const dates = frameDates(today, first, baseline?.last ?? null);

    // Lanes only for verticals with layers (roads); every other vertical leaves them empty.
    const packLayers = getPack(project.vertical).layers.map((l) => l.key);
    const ranged: LayerAllocation[] = packLayers.length
      ? allocs.flatMap((a) => (a.layer !== null && a.from !== null && a.to !== null ? [{ id: a.id, layer: a.layer, from: a.from, to: a.to, side: a.side }] : []))
      : [];
    const layers = packLayers.length ? [...packLayers, ...new Set(ranged.map((a) => a.layer).filter((l) => !packLayers.includes(l)))] : [];

    /** Allocations valued as progress/locations values them: min(done, quantity) x rate. */
    const valued = (done: Map<string, number>): ValuedAllocation[] =>
      allocs.map((a) => ({ id: a.id, locationNodeId: a.locationNodeId, value: a.value, achieved: Math.min(done.get(a.id) ?? 0, a.quantity) * a.rate }));

    // rollUp gives a result for every node it is given, so the lookups below always find one.
    const frames: TimelineFrame[] = dates.map((date) => {
      const { done, ranges } = progressAsOf(history, date);
      const planned = plannedValueByAllocation(plan, date);
      const totals = rollUpProgress(nodes, valued(done), planned, aiEstimates);
      return {
        date,
        nodes: nodes.map((n) => {
          const t = totals.get(n.id)!;
          return { id: n.id, percent: t.percent, plannedPercent: hasPlan ? t.plannedPercent : null };
        }),
        lanes: laneCoverage(layers, ranged, ranges, (id) => {
          const value = valueOf.get(id) ?? 0;
          return value > 0 ? (planned.get(id) ?? 0) / value : 0;
        }),
      };
    });

    // AI figures against all progress recorded, as progress/locations without a date reads them.
    const latest = rollUpProgress(nodes, valued(progressAsOf(history).done), new Map(), aiEstimates);
    const ai: TimelineAi[] = nodes.flatMap((n) => {
      const a = latest.get(n.id)!.ai;
      return a ? [{ id: n.id, percent: a.percent, reportedPercent: a.reportedPercent, variance: a.variance }] : [];
    });

    return { today, hasPlan, frames, ai };
  }
}
