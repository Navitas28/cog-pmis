import { Injectable } from "@nestjs/common";
import { type CashGranularity, type CostCurve, decimal, type INFLOW_BASES, type OUTFLOW_BASES } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { cashFlow, type MonthAmounts } from "./cash-flow";
import { cashMoves } from "./cash-moves";
import { CashForecastService } from "./cash-forecast.service";
import { spreadByMonth } from "./spread";

export interface CashFlowQuery {
  granularity: CashGranularity;
  inflowBasis: (typeof INFLOW_BASES)[number];
  outflowBasis: (typeof OUTFLOW_BASES)[number];
  fyStartMonth: number;
  /** Actuals up to this day. Defaults to today at the site, the day the forecast starts. */
  asOf?: string;
}

/**
 * Project cash flow (domain model 13.1). Baseline inflow is the cost-loaded planned value of the active baseline;
 * baseline outflow is its planned cost at budget rates. Actual inflow on the billed and certified bases comes from
 * running bills (each bill's increase on the previous one, so cumulative bills are not counted twice), received from
 * receipts. Actual outflow paid comes from recorded cash movements (ADR 0013); invoiced is approved vendor invoices less
 * credit notes, with tax, plus approved and paid expenses. The forecast is cash: received and paid up to
 * today, then the cash forecast lines (ADR 0015).
 */
@Injectable()
export class CashFlowService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly forecasts: CashForecastService,
  ) {}

  async get(ctx: RequestContext, projectId: string, query: CashFlowQuery) {
    // Checks access to the project first.
    const forecast = await this.forecasts.forProject(ctx, projectId);
    const q = { ...query, asOf: query.asOf ?? forecast.dataDate };
    const [baseline, plan, actuals] = await Promise.all([
      this.db.execute(sql`select id, name from baselines where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and active limit 1`),
      this.db.execute(sql`
        select ba.planned_start::text as start, ba.planned_finish::text as finish, bal.cost_curve, sum(bal.planned_value)::text as value, sum(bal.planned_cost)::text as cost
        from baseline_allocations bal
        join baselines b on b.id = bal.baseline_id
        join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id
        where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and b.active
          and ba.planned_start is not null and ba.planned_finish is not null
        group by ba.activity_id, ba.planned_start, ba.planned_finish, bal.cost_curve
      `),
      this.db.execute(sql`
        with bills as (
          select status, bill_date, certified_on, claimed_amount, certified_amount, previous_amount,
                 claimed_amount - coalesce(lag(claimed_amount) over (partition by contract_id order by number), 0) as billed
          from running_bills where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and status in ('claimed', 'certified')
        ),
        moves as (
          ${cashMoves(ctx.tenantId, sql`${projectId}`)}
        )
        select 'in' as series, to_char(bill_date, 'YYYY-MM') as month, sum(billed)::text as amount from bills
        where ${q.inflowBasis} = 'billed' and bill_date <= ${q.asOf} group by 2
        union all
        select 'in', to_char(certified_on, 'YYYY-MM'), sum(certified_amount - previous_amount)::text from bills
        where ${q.inflowBasis} = 'certified' and status = 'certified' and certified_on <= ${q.asOf} group by 2
        union all
        select direction, to_char(txn_date, 'YYYY-MM'), sum(amount)::text
        from moves
        where txn_date <= ${q.asOf}
          and ((direction = 'in' and basis = ${q.inflowBasis}) or (direction = 'out' and basis = ${q.outflowBasis}))
        group by 1, 2
        union all
        select 'cash_' || direction, to_char(txn_date, 'YYYY-MM'), sum(amount)::text
        from cash_transactions
        where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and txn_date <= ${q.asOf}
          and ((direction = 'in' and basis = 'received') or (direction = 'out' and basis = 'paid'))
        group by 1, 2
      `),
    ]);
    const planRows = plan.rows as { start: string; finish: string; cost_curve: CostCurve; value: string; cost: string }[];
    const planned = (key: "value" | "cost"): MonthAmounts => {
      const out: MonthAmounts = new Map();
      for (const r of planRows) for (const [m, v] of spreadByMonth(r[key], { start: r.start, finish: r.finish }, undefined, r.cost_curve)) out.set(m, decimal.add(out.get(m) ?? "0", v));
      return out;
    };
    const series = (name: string): MonthAmounts =>
      new Map((actuals.rows as { series: string; month: string; amount: string }[]).filter((r) => r.series === name).map((r) => [r.month, decimal.norm(r.amount)]));
    const result = cashFlow({
      inflow: { baseline: planned("value"), actual: series("in"), cash: series("cash_in") },
      outflow: { baseline: planned("cost"), actual: series("out"), cash: series("cash_out") },
      lines: forecast.lines.map((l) => ({ direction: l.direction, month: l.date.slice(0, 7), basis: l.basis, amount: l.amount })),
      asOf: q.asOf,
      granularity: q.granularity,
      fyStartMonth: q.fyStartMonth,
    });
    const b = baseline.rows[0] as Record<string, unknown> | undefined;
    return {
      ...q,
      currentMonth: q.asOf.slice(0, 7),
      baseline: b ? { id: String(b.id), name: String(b.name) } : null,
      /** How the forecast is made: from today, with what is still expected per basis (domain model 13.1). */
      forecast: { dataDate: forecast.dataDate, completion: forecast.completion, completionSource: forecast.completionSource, totals: forecast.totals },
      periods: result.periods,
    };
  }
}
