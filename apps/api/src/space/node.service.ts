import { Injectable, NotFoundException } from "@nestjs/common";
import { can, type CostCurve, HINDRANCE_REASON, type NodeSummary, type NodeSummaryActivity, type NodeSummaryAllocation, scheduleCalendarOf, type Side } from "@pmis/shared";
import { type SQL, sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { isUuid } from "../common/ids";
import { percentOf } from "../common/percent";
import type { RequestContext } from "../common/request-context";
import { latestAiEstimates } from "../observations/ai-estimate";
import { rollUp } from "../progress/rollup";
import { ProjectAccessService } from "../projects/project-access.service";
import { plannedFractionAt } from "../schedule/cost-loading";
import { projectForecast } from "../schedule/forecast.service";
import { SettingsService } from "../settings/settings.service";

/** How many of the newest open observations the summary lists. */
const LATEST_OBSERVATIONS = 5;

type Row = Record<string, unknown>;
/** A slice of the active baseline's planned value on one allocation. */
type PlanRow = { allocationId: string; value: number; start: string; finish: string; curve: CostCurve };
type Project = Awaited<ReturnType<ProjectAccessService["get"]>>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * The node summary (ADR 0027): progress, BOQ allocations, activities, observations, hindrances and task and comment
 * counts of a node's subtree (`path <@`), the same figures as the progress, BOQ and schedule screens.
 *
 * Each part reads what its own screen reads, narrowed to the subtree, and only when the role can view that screen's
 * module (BOQ, schedule, observations, periods for hindrances), so the panel never shows more than the role sees
 * elsewhere. Money is left in; the route's @Redact hides it from a role without the tag.
 */
@Injectable()
export class SpaceNodeService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly settings: SettingsService,
  ) {}

  /** GET /projects/:id/space/nodes/:nodeId. */
  async get(ctx: RequestContext, projectId: string, nodeId: string): Promise<NodeSummary> {
    const project = await this.access.get(ctx, projectId);
    if (!isUuid(nodeId)) throw new NotFoundException("Location not found");
    const today = todayIn(project.timezone);

    // The node with its ancestors, root first, and whether the active baseline has linked value at all (as
    // progress/locations decides `hasPlan`, project-wide).
    const chain = (
      await this.db.execute(sql`
        select n.id, n.node_type, n.code, n.name, n.id = t.id as self, t.path::text as root_path,
               exists (
                 select 1 from baseline_allocations bal join baselines b on b.id = bal.baseline_id and b.tenant_id = bal.tenant_id
                 where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and b.active
               ) as has_plan
        from location_nodes t
        join location_nodes n on n.tenant_id = t.tenant_id and n.project_id = t.project_id and n.path @> t.path
        where t.id = ${nodeId} and t.project_id = ${projectId} and t.tenant_id = ${ctx.tenantId}
        order by nlevel(n.path)
      `)
    ).rows as Row[];
    const self = chain.find((r) => r.self);
    if (!self) throw new NotFoundException("Location not found");
    /** Rows whose location `n` is in the subtree. */
    const inSubtree = sql`n.path <@ ${String(self.root_path)}::ltree`;

    const [work, plan, ai, activities, observations, hindrances, counts] = await Promise.all([
      this.work(ctx, projectId, inSubtree),
      this.plan(ctx, projectId, inSubtree),
      latestAiEstimates(this.db, ctx.tenantId, projectId),
      can(ctx.access, "schedule", "view") ? this.activities(ctx, project, inSubtree, today) : [],
      can(ctx.access, "observations", "view") ? this.observations(ctx, projectId, inSubtree) : { open: 0, latest: [] },
      can(ctx.access, "periods", "view") ? this.hindrances(ctx, projectId, inSubtree, today) : [],
      this.counts(ctx, projectId, nodeId),
    ]);

    return {
      node: {
        id: nodeId,
        nodeType: String(self.node_type),
        code: String(self.code),
        name: String(self.name),
        path: chain.filter((r) => !r.self).map((r) => ({ id: String(r.id), name: String(r.name), nodeType: String(r.node_type) })),
      },
      progress: progressOf(nodeId, work, plan, ai, today, Boolean(self.has_plan)),
      allocations: can(ctx.access, "boq", "view") ? work.map(allocationOf) : [],
      activities,
      observations,
      hindrances,
      counts,
    };
  }

  /**
   * Allocations in the subtree, in BOQ order, with done quantity and the value and achieved value progress/locations
   * rolls up (done capped at the allocated quantity there, as on every progress screen).
   */
  private async work(ctx: RequestContext, projectId: string, inSubtree: SQL) {
    const res = await this.db.execute(sql`
      select a.id, a.boq_item_id, a.location_node_id, n.name as location_name, a.layer, a.from_chainage, a.to_chainage, a.side,
             a.quantity, b.code as item_code, b.name as item_name, b.unit, b.rate, round(a.quantity * b.rate, 2) as amount,
             d.done, a.quantity - d.done as left_quantity,
             a.quantity * coalesce(b.rate, 0) as value, least(d.done, a.quantity) * coalesce(b.rate, 0) as achieved
      from allocations a
      join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      cross join lateral (
        select coalesce(sum(pe.quantity), 0) as done from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id
      ) d
      where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and ${inSubtree}
      order by b.path, a.from_chainage nulls first, n.path, a.layer nulls first, a.side nulls first, a.id
    `);
    return res.rows as Row[];
  }

  /** The active baseline's planned value of allocations in the subtree, with the dates and curve that spread it. */
  private async plan(ctx: RequestContext, projectId: string, inSubtree: SQL): Promise<PlanRow[]> {
    const res = await this.db.execute(sql`
      select bal.allocation_id, bal.planned_value, bal.cost_curve, ba.planned_start, ba.planned_finish
      from baseline_allocations bal
      join baselines b on b.id = bal.baseline_id and b.tenant_id = bal.tenant_id
      join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id and ba.tenant_id = bal.tenant_id
      join allocations a on a.id = bal.allocation_id and a.tenant_id = bal.tenant_id
      join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and b.active and ${inSubtree}
    `);
    return (res.rows as Row[]).map((r) => ({
      allocationId: String(r.allocation_id),
      value: Number(r.planned_value),
      start: String(r.planned_start),
      finish: String(r.planned_finish),
      curve: r.cost_curve as CostCurve,
    }));
  }

  /** Activities linked to work in the subtree, each once, by planned start, with the schedule forecast (ADR 0014). */
  private async activities(ctx: RequestContext, project: Project, inSubtree: SQL, today: string): Promise<NodeSummaryActivity[]> {
    const rows = this.db.execute(sql`
      select act.id, coalesce(nullif(act.source_fields->>'wbsCode', ''), act.wbs) as code, act.name,
             act.planned_start::text as planned_start, act.planned_finish::text as planned_finish
      from activities act
      where act.project_id = ${project.id} and act.tenant_id = ${ctx.tenantId}
        and exists (
          select 1 from activity_allocations aa
          join allocations a on a.id = aa.allocation_id and a.tenant_id = aa.tenant_id
          join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
          where aa.activity_id = act.id and aa.tenant_id = act.tenant_id and ${inSubtree}
        )
      order by act.planned_start nulls last, act.sort, act.wbs
    `);
    const calendar = scheduleCalendarOf(await this.settings.forProject(ctx, project));
    const [linked, forecast] = await Promise.all([rows, projectForecast(this.db, ctx.tenantId, project.id, { calendar, dataDate: today })]);
    const byId = new Map(forecast.activities.map((f) => [f.id, f]));
    return (linked.rows as Row[]).map((r) => {
      const f = byId.get(String(r.id));
      return {
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        status: f?.status ?? "not_started",
        plannedStart: str(r.planned_start),
        plannedFinish: str(r.planned_finish),
        actualStart: f?.actualStart ?? null,
        actualFinish: f?.actualFinish ?? null,
        projectedFinish: f?.projectedFinish ?? null,
        slackDays: f?.slackDays ?? null,
        delayDays: f?.delayDays ?? null,
        critical: f?.critical ?? false,
      };
    });
  }

  /** Open observations placed in the subtree (the review queue's open ones): how many, and the newest few. */
  private async observations(ctx: RequestContext, projectId: string, inSubtree: SQL): Promise<NodeSummary["observations"]> {
    const res = await this.db.execute(sql`
      select o.id, o.captured_at, o.status, o.estimated_percent, o.confidence, o.note,
             b.code as item_code, b.name as item_name, ac.name as activity_name, count(*) over () as open
      from observations o
      join location_nodes n on n.id = o.location_node_id and n.tenant_id = o.tenant_id
      left join allocations a on a.id = o.allocation_id and a.tenant_id = o.tenant_id
      left join boq_items b on b.id = a.boq_item_id and b.tenant_id = o.tenant_id
      left join activities ac on ac.id = o.activity_id and ac.tenant_id = o.tenant_id
      where o.project_id = ${projectId} and o.tenant_id = ${ctx.tenantId} and o.status in ('pending_review', 'shown') and ${inSubtree}
      order by o.captured_at desc, o.created_at desc
      limit ${LATEST_OBSERVATIONS}
    `);
    const rows = res.rows as Row[];
    return {
      open: rows.length ? Number(rows[0]!.open) : 0,
      latest: rows.map((r) => ({
        id: String(r.id),
        capturedAt: new Date(r.captured_at as string).toISOString(),
        status: String(r.status),
        workName: r.item_code !== null ? `${String(r.item_code)} ${String(r.item_name)}` : String(r.activity_name ?? ""),
        estimatedPercent: Number(r.estimated_percent),
        confidence: Number(r.confidence),
        note: str(r.note),
      })),
    };
  }

  /** Open recovery actions of period reviews that gave the hindrance reason, for work in the subtree (as on the project home). */
  private async hindrances(ctx: RequestContext, projectId: string, inSubtree: SQL, today: string): Promise<NodeSummary["hindrances"]> {
    const res = await this.db.execute(sql`
      select t.id, t.title, p.start_date::text as since, t.due_date::text as due_date, ps.allocation_id, b.code as item_code, b.name as item_name
      from period_snapshots ps
      join periods p on p.id = ps.period_id and p.tenant_id = ps.tenant_id
      join tasks t on t.id = ps.task_id and t.tenant_id = ps.tenant_id
      join allocations a on a.id = ps.allocation_id and a.tenant_id = ps.tenant_id
      join boq_items b on b.id = a.boq_item_id and b.tenant_id = ps.tenant_id
      join location_nodes n on n.id = a.location_node_id and n.tenant_id = ps.tenant_id
      where ps.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId} and ps.reason = ${HINDRANCE_REASON} and t.status = 'open' and ${inSubtree}
      order by t.due_date nulls last, p.start_date, b.code
    `);
    return (res.rows as Row[]).map((r) => {
      const dueDate = str(r.due_date);
      return {
        id: String(r.id),
        title: String(r.title),
        since: String(r.since),
        dueDate,
        overdue: dueDate !== null && dueDate < today,
        allocationId: String(r.allocation_id),
        itemCode: String(r.item_code),
        itemName: String(r.item_name),
      };
    });
  }

  /**
   * Open tasks and comments on the node itself. Both need view on locations, as the task list and comment threads
   * do; a task assigned to the caller always counts, and without view on tasks only those do.
   */
  private async counts(ctx: RequestContext, projectId: string, nodeId: string): Promise<NodeSummary["counts"]> {
    const seesLocations = can(ctx.access, "locations", "view");
    const allTasks = seesLocations && can(ctx.access, "tasks", "view");
    const res = await this.db.execute(sql`
      select
        (select count(*)::int from tasks t
         where t.tenant_id = ${ctx.tenantId} and t.project_id = ${projectId} and t.entity_type = 'location' and t.entity_id = ${nodeId}
           and t.status = 'open' ${allTasks ? sql`` : sql`and t.assignee_id = ${ctx.identityId}`}) as open_tasks,
        ${
          seesLocations
            ? sql`(select count(*)::int from comments c where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.entity_type = 'location' and c.entity_id = ${nodeId})`
            : sql`0`
        } as comments
    `);
    const r = res.rows[0] as Row;
    return { openTasks: Number(r.open_tasks), comments: Number(r.comments) };
  }
}

/** A BOQ allocation row as the contract gives it. */
function allocationOf(r: Row): NodeSummaryAllocation {
  const allocated = Number(r.quantity);
  return {
    id: String(r.id),
    boqItemId: String(r.boq_item_id),
    itemCode: String(r.item_code),
    itemName: String(r.item_name),
    unit: str(r.unit),
    locationId: String(r.location_node_id),
    locationName: String(r.location_name),
    layer: str(r.layer),
    fromChainage: num(r.from_chainage),
    toChainage: num(r.to_chainage),
    side: (r.side as Side | null) ?? null,
    allocatedQuantity: String(r.quantity),
    doneQuantity: String(r.done),
    leftQuantity: String(r.left_quantity),
    percent: percentOf(Math.min(Number(r.done), allocated), allocated),
    rate: str(r.rate),
    amount: str(r.amount),
  };
}

/**
 * The subtree's value-weighted progress, computed as progress/locations computes its row for the node: every allocation
 * in the subtree rolls up into the node with `rollUp`, planned value from the active baseline at today, AI figures over
 * the allocations with an AI estimate.
 */
function progressOf(
  nodeId: string,
  work: Row[],
  plan: PlanRow[],
  ai: Awaited<ReturnType<typeof latestAiEstimates>>,
  today: string,
  hasPlan: boolean,
): NodeSummary["progress"] {
  const plannedByAlloc = new Map<string, number>();
  for (const p of plan) plannedByAlloc.set(p.allocationId, (plannedByAlloc.get(p.allocationId) ?? 0) + p.value * plannedFractionAt(p.start, p.finish, today, p.curve));
  const node = rollUp(
    [{ id: nodeId, parentId: null }],
    work.map((a) => {
      const estimate = ai.get(String(a.id));
      return {
        locationNodeId: nodeId,
        value: Number(a.value),
        achieved: Number(a.achieved),
        planned: plannedByAlloc.get(String(a.id)) ?? 0,
        ai: estimate ? { estimated: (estimate.percent / 100) * Number(a.value) } : undefined,
      };
    }),
  ).get(nodeId)!;
  return {
    percent: node.percent,
    plannedPercent: hasPlan ? node.plannedPercent : null,
    ai: node.ai ? { value: node.ai.value.toFixed(2), percent: node.ai.percent, reportedPercent: node.ai.reportedPercent, variance: node.ai.variance } : null,
    value: node.value.toFixed(2),
    achievedValue: node.achieved.toFixed(2),
    plannedValue: node.planned.toFixed(2),
  };
}
