import { Injectable } from "@nestjs/common";
import { aiVarianceLevel, type AttentionKind, can, type CostCurve, decimal, homeWidgets, type Settings } from "@pmis/shared";
import { type SQL, sql } from "drizzle-orm";
import { ApprovalsService } from "../approvals/approvals.service";
import { moneyPosition } from "../billing/money";
import { pricedItem } from "../boq/item-gaps";
import { CashFlowService } from "../cashflow/cash-flow.service";
import { cashMoves } from "../cashflow/cash-moves";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { GapsService } from "../gaps/gaps.service";
import type { RequestContext } from "../common/request-context";
import { uuidArray } from "../imports/sql";
import { latestAiEstimates, outdatedByNewer, outdatedByProgress } from "../observations/ai-estimate";
import { liveFigures, periodTotals, snapshotFigures } from "../periods/periods";
import { ProjectsService } from "../projects/projects.service";
import { SettingsService } from "../settings/settings.service";
import { plannedFractionAt } from "../schedule/cost-loading";
import { planFacts } from "../schedule/plan-facts";
import { projectHealth } from "./health";
import { portfolioCashFlow } from "./portfolio-cash";

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Portfolio home (domain model 19): every visible project with its status, the money position, what needs attention,
 * the approvals waiting for the caller, cash flow vs budget and cost overrun risk. Figures come from the same records
 * as the project screens and reports, so numbers match. Widgets the company's layout hides, or the role may not see,
 * are not worked out (ADR 0023).
 */
@Injectable()
export class HomeService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly projects: ProjectsService,
    private readonly settings: SettingsService,
    private readonly approvals: ApprovalsService,
    private readonly cashFlows: CashFlowService,
    private readonly gaps: GapsService,
  ) {}

  async portfolio(ctx: RequestContext) {
    const [list, tenantSettings] = await Promise.all([this.projects.list(ctx), this.settings.ofTenant(ctx.tenantId)]);
    const ids = list.map((p) => p.id);
    const idSql = ids.length ? sql.join(ids.map((i) => sql`${i}`), sql`, `) : sql`null`;
    const widgets = homeWidgets(tenantSettings.homeLayout, "portfolio", ctx.access.fields);
    const [approvalsWaiting, cashFlow, costRisk] = await Promise.all([
      widgets.includes("approvals") ? this.approvals.waitingFor(ctx, ids) : null,
      widgets.includes("cash_flow") && can(ctx.access, "cash", "view") ? this.cashFlow(ctx, ids) : null,
      // Cost to date comes from cash records, so it needs cash view like the cash flow report.
      widgets.includes("cost_risk") && can(ctx.access, "cash", "view") ? this.costRisk(ctx, idSql, list) : null,
    ]);
    const [settingsBy, plan, facts, priced, cash, pending, overdue, tz, periodRows, blockingGaps, spans] = await Promise.all([
      this.settings.forProjects(ctx, ids),
      this.db.execute(sql`
        select b.project_id, bal.planned_value, bal.cost_curve, ba.planned_start, ba.planned_finish
        from baseline_allocations bal
        join baselines b on b.id = bal.baseline_id and b.active
        join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id
        where b.tenant_id = ${ctx.tenantId} and b.project_id in (${idSql})
          and ba.planned_start is not null and ba.planned_finish is not null
      `),
      // The active baseline of each project and the value its plan has, as the baseline_no_value gap rule reads them.
      planFacts(this.db, ctx.tenantId, ids),
      // Projects with at least one BOQ item carrying value (a quantity and a rate).
      this.db.execute(sql`
        select distinct boq_items.project_id from boq_items
        where boq_items.tenant_id = ${ctx.tenantId} and boq_items.project_id in (${idSql}) and ${pricedItem("boq_items")}
      `),
      moneyPosition(this.db, ctx.tenantId, idSql),
      this.db.execute(sql`
        select o.project_id, count(*)::int as n from observations o
        where o.tenant_id = ${ctx.tenantId} and o.project_id in (${idSql}) and o.status in ('pending_review', 'shown')
          and not ${outdatedByProgress} and not ${outdatedByNewer}
        group by o.project_id
      `),
      this.db.execute(sql`
        select t.project_id, t.due_date::text as due, p.timezone from tasks t join projects p on p.id = t.project_id
        where t.tenant_id = ${ctx.tenantId} and t.project_id in (${idSql}) and t.status = 'open' and t.due_date is not null and t.period_id is not null
      `),
      this.db.execute(sql`select id, timezone from projects where tenant_id = ${ctx.tenantId} and id in (${idSql})`),
      this.db.execute(sql`
        select distinct on (project_id) id, project_id, kind, start_date::text as start, end_date::text as "end", status, behind_threshold_pct
        from periods where tenant_id = ${ctx.tenantId} and project_id in (${idSql})
        order by project_id, start_date desc
      `),
      this.gaps.blockingCounts(ctx, ids),
      // The schedule's span, shown on a project's card in place of start and finish dates the project does not have.
      this.db.execute(sql`
        select project_id, min(planned_start)::text as start, max(planned_finish)::text as finish from activities
        where tenant_id = ${ctx.tenantId} and project_id in (${idSql}) group by project_id
      `),
    ]);

    const timezone = new Map((tz.rows as Record<string, unknown>[]).map((r) => [String(r.id), String(r.timezone)]));
    // Headline date: the first project's site day. Each project's own checks use its own timezone.
    const today = todayIn([...timezone.values()][0] ?? "UTC");
    // Planned value to date of each active baseline's dated activities.
    const plannedValue = new Map<string, number>();
    for (const r of plan.rows as Record<string, unknown>[]) {
      const k = String(r.project_id);
      const on = todayIn(timezone.get(k) ?? "UTC");
      plannedValue.set(k, (plannedValue.get(k) ?? 0) + Number(r.planned_value) * plannedFractionAt(String(r.planned_start), String(r.planned_finish), on, r.cost_curve as CostCurve));
    }
    const span = new Map((spans.rows as Record<string, unknown>[]).map((r) => [String(r.project_id), { start: (r.start as string) ?? null, finish: (r.finish as string) ?? null }]));
    const hasPricedItems = new Set((priced.rows as Record<string, unknown>[]).map((r) => String(r.project_id)));
    const pendingBy = new Map((pending.rows as Record<string, unknown>[]).map((r) => [String(r.project_id), Number(r.n)]));
    const overdueBy = new Map<string, number>();
    for (const r of overdue.rows as Record<string, unknown>[]) {
      if (String(r.due) < todayIn(String(r.timezone))) overdueBy.set(String(r.project_id), (overdueBy.get(String(r.project_id)) ?? 0) + 1);
    }
    const latestPeriod = new Map((periodRows.rows as Record<string, unknown>[]).map((r) => [String(r.project_id), { id: String(r.id), kind: String(r.kind), start: String(r.start), end: String(r.end), status: String(r.status), behindThresholdPct: r.behind_threshold_pct === null ? null : Number(r.behind_threshold_pct) }]));

    const projects = await Promise.all(
      list.map(async (p) => {
        const allocated = Number(p.allocatedValue);
        const plannedPercent = plannedValue.has(p.id) && allocated > 0 ? r1((plannedValue.get(p.id)! / allocated) * 100) : null;
        const settings = settingsBy.get(p.id)!;
        const planOf = facts.get(p.id) ?? { baseline: null, hasAllocatedValue: false };
        const status = projectHealth({ plannedPercent, achievedPercent: p.progressPercent, hasPricedItems: hasPricedItems.has(p.id), plan: planOf }, settings);
        const [aiFlags, period] = await Promise.all([this.aiFlags(ctx, p.id, settings), this.periodSummary(ctx, p.id, latestPeriod.get(p.id), settings)]);
        return {
          ...p,
          // A planned percent off a baseline without value would read 0%: it is left out like the status.
          plannedPercent: status.health === "no_value" ? null : plannedPercent,
          health: status.health,
          healthReason: status.reason,
          baselineName: planOf.baseline?.name ?? null,
          scheduleStart: span.get(p.id)?.start ?? null,
          scheduleFinish: span.get(p.id)?.finish ?? null,
          aiFlags,
          pendingReview: pendingBy.get(p.id) ?? 0,
          overdueActions: overdueBy.get(p.id) ?? 0,
          period,
        };
      }),
    );

    // Money from bills and cash records (ADR 0013); numbers for the screen, computed exactly.
    const money = {
      contractValue: r2(list.reduce((s, p) => s + Number(p.boqValue), 0)),
      workDone: r2(list.reduce((s, p) => s + Number(p.achievedValue), 0)),
      billed: Number(cash.billed),
      certified: Number(cash.certified),
      received: Number(cash.received),
      paid: Number(cash.paid),
      receivable: Number(cash.receivable),
      retentionHeld: Number(cash.retentionHeld),
      netCash: Number(decimal.sub(cash.received, cash.paid)),
    };

    const attention: { kind: AttentionKind; projectId: string; projectName: string; count: number; periodId?: string }[] = [];
    for (const p of projects) {
      const base = { projectId: p.id, projectName: p.name };
      if (p.health === "critical" || p.health === "delayed") attention.push({ kind: p.health, ...base, count: 1 });
      if (p.overdueActions) attention.push({ kind: "overdue_action", ...base, count: p.overdueActions });
      if (p.period?.status === "open" && p.period.end < todayIn(timezone.get(p.id) ?? "UTC")) attention.push({ kind: "period_to_close", ...base, count: 1, periodId: p.period.id });
      if (p.aiFlags) attention.push({ kind: "ai_variance", ...base, count: p.aiFlags });
      if (p.pendingReview) attention.push({ kind: "pending_review", ...base, count: p.pendingReview });
      // Open blocking data gaps the caller can see (ADR 0026): the project cannot bill or record progress until fixed.
      if (blockingGaps.has(p.id)) attention.push({ kind: "blocking_gaps", ...base, count: blockingGaps.get(p.id)! });
    }
    return { today, widgets, projects, money, attention, approvals: approvalsWaiting, cashFlow, costRisk };
  }

  /** Portfolio cash flow vs budget: each project's monthly cash flow report on its default bases, added up. */
  private async cashFlow(ctx: RequestContext, ids: string[]) {
    const reports = await Promise.all(ids.map((id) => this.cashFlows.get(ctx, id, { granularity: "month", inflowBasis: "received", outflowBasis: "paid", fyStartMonth: 4 })));
    return portfolioCashFlow(reports);
  }

  /**
   * Cost overrun risk per project (domain model 19): the cost incurred to date against the budget cost of the work
   * done, from the same records as the BOQ (budget amounts, done and allocated quantities, budget rates) and the cash
   * flow report, before tax as budget rates are. Cost incurred is what vendors have invoiced, or what was paid where that is more (a company that does
   * not record invoices). Worst first.
   */
  private async costRisk(ctx: RequestContext, idSql: SQL, list: { id: string; name: string; code: string }[]) {
    if (!list.length) return [];
    const [budget, cost] = await Promise.all([
      this.db.execute(sql`
        with allocated as (
          select a.boq_item_id, sum(a.quantity) as quantity from allocations a
          where a.tenant_id = ${ctx.tenantId} and a.project_id in (${idSql}) group by a.boq_item_id
        ),
        done as (
          select a.boq_item_id, sum(pe.quantity) as quantity
          from progress_entries pe join allocations a on a.id = pe.allocation_id and a.tenant_id = pe.tenant_id
          where pe.tenant_id = ${ctx.tenantId} and a.project_id in (${idSql}) group by a.boq_item_id
        ),
        leaf as (
          select l.project_id, coalesce(l.budget_quantity, l.quantity) * coalesce(l.budget_rate, 0) as budget,
                 least(coalesce(d.quantity, 0), coalesce(al.quantity, 0)) * coalesce(l.budget_rate, 0) as earned
          from boq_items l
          left join done d on d.boq_item_id = l.id
          left join allocated al on al.boq_item_id = l.id
          where l.tenant_id = ${ctx.tenantId} and l.project_id in (${idSql}) and l.is_leaf
        )
        select project_id, sum(budget)::text as budget, sum(earned)::text as earned from leaf group by project_id
      `),
      this.db.execute(sql`
        select c.project_id, greatest(
                 coalesce(sum(c.amount) filter (where c.basis = 'invoiced'), 0),
                 coalesce(sum(c.amount) filter (where c.basis = 'paid'), 0)
               )::text as cost
        from (${cashMoves(ctx.tenantId, idSql, { beforeTax: true })}) c join projects p on p.id = c.project_id and p.tenant_id = ${ctx.tenantId}
        where c.direction = 'out'
          and c.txn_date <= (now() at time zone p.timezone)::date
        group by c.project_id
      `),
    ]);
    const budgetBy = new Map((budget.rows as { project_id: string; budget: string; earned: string }[]).map((r) => [r.project_id, r]));
    const costBy = new Map((cost.rows as { project_id: string; cost: string }[]).map((r) => [r.project_id, r.cost]));
    return list
      .map((p) => {
        const b = budgetBy.get(p.id);
        const budgetOfWorkDone = decimal.round(b?.earned ?? "0", 2);
        const costToDate = decimal.round(costBy.get(p.id) ?? "0", 2);
        const costOverrun = decimal.sub(costToDate, budgetOfWorkDone);
        const costOverrunPercent = Number(budgetOfWorkDone) > 0 ? Math.round((Number(costOverrun) / Number(budgetOfWorkDone)) * 1000) / 10 : null;
        return { projectId: p.id, projectName: p.name, projectCode: p.code, budgetTotal: decimal.round(b?.budget ?? "0", 2), budgetOfWorkDone, costToDate, costOverrun, costOverrunPercent };
      })
      .sort((a, b) => (b.costOverrunPercent ?? -1e9) - (a.costOverrunPercent ?? -1e9));
  }

  /** Allocations where reported and AI estimate differ by the project's variance threshold or more, either way (the same rule as the screens). */
  private async aiFlags(ctx: RequestContext, projectId: string, settings: Settings) {
    const ai = await latestAiEstimates(this.db, ctx.tenantId, projectId);
    // Only work the AI has an estimate for can be flagged.
    if (!ai.size) return 0;
    const allocs = await this.db.execute(sql`
      select a.id, a.quantity, coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done
      from allocations a where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
        and a.id = any(${uuidArray([...ai.keys()])})
    `);
    let n = 0;
    for (const a of allocs.rows as Record<string, unknown>[]) {
      const est = ai.get(String(a.id));
      const qty = Number(a.quantity);
      if (!est || !(qty > 0)) continue;
      const reported = (Math.min(Number(a.done), qty) / qty) * 100;
      if (aiVarianceLevel(reported - est.percent, settings) === "flag") n++;
    }
    return n;
  }

  /** The latest period's target and achieved value, frozen if closed. */
  private async periodSummary(
    ctx: RequestContext,
    projectId: string,
    period: { id: string; kind: string; start: string; end: string; status: string; behindThresholdPct: number | null } | undefined,
    settings: Settings,
  ) {
    if (!period) return null;
    const { behindThresholdPct, ...p } = period;
    const figures = p.status === "closed" ? await snapshotFigures(this.db, ctx.tenantId, p.id) : await liveFigures(this.db, ctx.tenantId, projectId, p.id, p);
    const { targetValue, achievedValue, behind } = periodTotals(figures, behindThresholdPct ?? settings.periodBehindThresholdPct);
    return { ...p, targetValue, achievedValue, behind };
  }
}
