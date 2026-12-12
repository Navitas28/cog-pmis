import { Injectable } from "@nestjs/common";
import type { CashGranularity, CostCurve, INFLOW_BASES, OUTFLOW_BASES } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { plannedValueByMonth } from "../schedule/cost-loading";
import { cashFlow, type MonthAmounts } from "./cash-flow";

export interface CashFlowQuery {
  granularity: CashGranularity;
  inflowBasis: (typeof INFLOW_BASES)[number];
  outflowBasis: (typeof OUTFLOW_BASES)[number];
  fyStartMonth: number;
  asOf: string;
}

/**
 * Project cash flow (domain model 13.1). Baseline inflow is the cost-loaded planned value of the active baseline;
 * baseline outflow is its planned cost at budget rates. Actual inflow on the billed and certified bases comes from
 * running bills (each bill's increase on the previous one, so cumulative bills are not counted twice), received from
 * receipts; actual outflow from recorded cash movements (ADR 0013).
 */
@Injectable()
export class CashFlowService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
  ) {}

  async get(ctx: RequestContext, projectId: string, q: CashFlowQuery) {
    await this.access.get(ctx, projectId);
    const [baseline, plan, actuals] = await Promise.all([
      this.db.execute(sql`select id, name from baselines where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and active limit 1`),
      this.db.execute(sql`
        select ba.planned_start, ba.planned_finish, bal.cost_curve, sum(bal.planned_value) as value, sum(bal.planned_cost) as cost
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
        )
        select 'in' as direction, to_char(bill_date, 'YYYY-MM') as month, sum(billed) as amount from bills
        where ${q.inflowBasis} = 'billed' and bill_date <= ${q.asOf} group by 2
        union all
        select 'in', to_char(certified_on, 'YYYY-MM'), sum(certified_amount - previous_amount) from bills
        where ${q.inflowBasis} = 'certified' and status = 'certified' and certified_on <= ${q.asOf} group by 2
        union all
        select direction, to_char(txn_date, 'YYYY-MM'), sum(amount)
        from cash_transactions
        where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and txn_date <= ${q.asOf}
          and ((direction = 'in' and basis = ${q.inflowBasis}) or (direction = 'out' and basis = ${q.outflowBasis}))
        group by 1, 2
      `),
    ]);
    const planRows = (plan.rows as Record<string, unknown>[]).map((r) => ({ start: String(r.planned_start), finish: String(r.planned_finish), value: Number(r.value), cost: Number(r.cost), curve: r.cost_curve as CostCurve }));
    const actual = (direction: string): MonthAmounts =>
      new Map((actuals.rows as Record<string, unknown>[]).filter((r) => r.direction === direction).map((r) => [String(r.month), Number(r.amount)]));
    const result = cashFlow({
      inflow: { baseline: plannedValueByMonth(planRows), actual: actual("in") },
      outflow: { baseline: plannedValueByMonth(planRows.map((r) => ({ ...r, value: r.cost }))), actual: actual("out") },
      asOf: q.asOf,
      granularity: q.granularity,
      fyStartMonth: q.fyStartMonth,
    });
    const b = baseline.rows[0] as Record<string, unknown> | undefined;
    return {
      ...q,
      currentMonth: q.asOf.slice(0, 7),
      baseline: b ? { id: String(b.id), name: String(b.name) } : null,
      /** How the forecast is made, shown next to the figures (domain model 13.1). */
      forecastBasis: "Actuals for closed months; the rest of the baseline re-spread over its remaining months. Payment terms not applied yet.",
      periods: result.periods,
    };
  }
}
