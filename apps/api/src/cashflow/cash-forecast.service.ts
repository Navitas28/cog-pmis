import { Injectable } from "@nestjs/common";
import { categoryKey, type CostCurve, decimal, FORECAST_BASES, type ForecastBasis, paymentTerms, type PaymentTerms } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { BillsService } from "../billing/bills.service";
import { measuredWork } from "../billing/measured";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { ScheduleForecastService } from "../schedule/forecast.service";
import { SettingsService } from "../settings/settings.service";
import { VariationsService } from "../variations/variations.service";
import { cashForecast, type ForecastBill, type ForecastCost, type ForecastLine, type ForecastWork, type WorkSource } from "./cash-forecast";
import { type AllocationWork, type ItemBasis, remainingWork } from "./remaining-work";
import { spreadByMonth } from "./spread";

export interface CashForecast {
  /** Today at the site: the forecast starts here. */
  dataDate: string;
  /** Completion for retention released at completion: the schedule's projected finish, else the planned end, else today. */
  completion: string;
  completionSource: "projected" | "planned" | "today";
  /** The contract's current terms, applied to bills not made yet. */
  currentTerms: PaymentTerms | null;
  /** Inflow still expected per basis, and outflow still to pay. */
  totals: { inflow: Record<ForecastBasis, string>; outflow: string };
  /** Names of the activities lines refer to. */
  activities: Record<string, { wbs: string; name: string }>;
  lines: ForecastLine[];
}

/**
 * Cash forecast of a project (domain model 13.1, ADR 0015): bills with their copied terms (BillsService.ledger), the
 * work left per allocation (remaining-work.ts) spread over the projected dates of its activities (C4), and the
 * contract's current terms for bills not made yet. Nothing is stored; every read recalculates.
 */
@Injectable()
export class CashForecastService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly bills: BillsService,
    private readonly schedule: ScheduleForecastService,
    private readonly variations: VariationsService,
    private readonly settings: SettingsService,
  ) {}

  async forProject(ctx: RequestContext, projectId: string): Promise<CashForecast> {
    const project = await this.access.get(ctx, projectId);
    const t = ctx.tenantId;
    const [ledger, schedule, terms, settings, itemRows, allocRows, linkRows, billedRows] = await Promise.all([
      this.bills.ledger(ctx, projectId),
      this.schedule.forProject(ctx, projectId),
      this.variations.itemTerms(ctx, projectId),
      this.settings.forProject(ctx, project),
      this.db.execute(sql`
        select id, status, quantity::text as quantity, rate::text as rate, coalesce(budget_rate, 0)::text as budget_rate, category
        from boq_items where project_id = ${projectId} and tenant_id = ${t} and is_leaf
      `),
      this.db.execute(sql`
        select a.id, a.boq_item_id, a.quantity::text as quantity,
               coalesce((select sum(p.quantity) from progress_entries p where p.allocation_id = a.id and p.tenant_id = a.tenant_id), 0)::text as reported
        from allocations a where a.project_id = ${projectId} and a.tenant_id = ${t}
        order by a.created_at, a.id
      `),
      this.db.execute(sql`
        select aa.activity_id, aa.allocation_id, aa.weight::text as weight, act.cost_curve, act.wbs, act.name
        from activity_allocations aa join activities act on act.id = aa.activity_id and act.tenant_id = aa.tenant_id
        where act.project_id = ${projectId} and aa.tenant_id = ${t}
      `),
      this.db.execute(sql`
        with latest as (
          select distinct on (contract_id) id, status from running_bills
          where project_id = ${projectId} and tenant_id = ${t} and status in ('claimed', 'certified')
          order by contract_id, number desc
        )
        select l.allocation_id, (case when b.status = 'certified' then l.certified_quantity else l.claimed_quantity end)::text as q
        from running_bill_lines l join latest b on b.id = l.bill_id where l.tenant_id = ${t}
      `),
    ]);
    const dataDate = schedule.dataDate;
    const completion = ledger.completionDate ?? dataDate;
    const currentMonth = dataDate.slice(0, 7);
    const measured = await measuredWork(this.db, t, projectId, dataDate);

    // What each item may still bill: confirmed items up to their approved quantity, at their rate history. Items of a
    // draft BOQ are forecast at their quantity and rate, as the contract they are expected to become; items proposed on
    // a pending variation and cancelled items bill nothing.
    const termsOf = new Map(terms.map((x) => [x.boqItemId, x]));
    const items = new Map<string, ItemBasis & { category: string | null }>();
    for (const r of itemRows.rows as { id: string; status: string; quantity: string | null; rate: string | null; budget_rate: string; category: string | null }[]) {
      const x = termsOf.get(r.id);
      const draft = r.status === "draft";
      items.set(r.id, {
        approvedQuantity: draft ? (r.quantity ?? "0") : x?.billable ? x.approvedQuantity : null,
        rates: draft ? { baseRate: r.rate, rateChanges: [] } : { baseRate: x?.baseRate ?? null, rateChanges: x?.rateChanges ?? [] },
        budgetRate: r.budget_rate,
        category: r.category,
      });
    }
    const billed = new Map((billedRows.rows as { allocation_id: string; q: string | null }[]).map((r) => [r.allocation_id, decimal.norm(r.q ?? "0")]));
    const allocations: AllocationWork[] = (allocRows.rows as { id: string; boq_item_id: string; quantity: string; reported: string }[]).map((r) => ({
      allocationId: r.id,
      boqItemId: r.boq_item_id,
      quantity: decimal.norm(r.quantity),
      reported: decimal.round(r.reported, 4),
      measured: measured.get(r.id) ?? [],
      billed: billed.get(r.id) ?? "0",
    }));
    const remaining = remainingWork(items, allocations, dataDate);

    // Work still to do follows its activities' projected dates, split by link weight; work no dated activity plans is
    // spread from today to completion.
    const projected = new Map(schedule.activities.filter((a) => a.projectedStart && a.projectedFinish).map((a) => [a.id, { start: a.projectedStart!, finish: a.projectedFinish! }]));
    const links = new Map<string, { activityId: string; weight: string; curve: CostCurve | null }[]>();
    const activities: CashForecast["activities"] = {};
    for (const r of linkRows.rows as { activity_id: string; allocation_id: string; weight: string; cost_curve: CostCurve | null; wbs: string; name: string }[]) {
      if (!projected.has(r.activity_id)) continue;
      links.set(r.allocation_id, [...(links.get(r.allocation_id) ?? []), { activityId: r.activity_id, weight: r.weight, curve: r.cost_curve }]);
      activities[r.activity_id] = { wbs: r.wbs, name: r.name };
    }
    const categoryCurves = new Map(Object.entries(settings.costCurvesByCategory ?? {}).map(([k, v]) => [categoryKey(k), v]));

    const work = new Map<string, ForecastWork>();
    const costs = new Map<string, ForecastCost>();
    const keyOf = (source: WorkSource, month: string) => `${source.kind === "activity" ? source.activityId : source.kind}|${month}`;
    let measuredNotBilled = "0";
    let reportedNotMeasured = "0";
    for (const a of allocations) {
      const r = remaining.get(a.allocationId)!;
      measuredNotBilled = decimal.add(measuredNotBilled, r.measuredNotBilled);
      reportedNotMeasured = decimal.add(reportedNotMeasured, r.reportedNotMeasured);
      const category = items.get(a.boqItemId)?.category;
      const own = links.get(a.allocationId) ?? [];
      const parts = own.length
        ? own.map((l) => ({
            source: { kind: "activity", activityId: l.activityId } as WorkSource,
            window: projected.get(l.activityId)!,
            curve: l.curve ?? (category ? categoryCurves.get(categoryKey(category)) : undefined) ?? "linear",
            weight: weightUnits(l.weight),
          }))
        : [{ source: { kind: "unscheduled" } as WorkSource, window: { start: dataDate, finish: completion }, curve: "linear" as CostCurve, weight: 1 }];
      const toDo = splitByWeight(r.toDo, parts.map((p) => p.weight));
      const toDoCost = splitByWeight(r.toDoCost, parts.map((p) => p.weight));
      for (const [i, p] of parts.entries()) {
        for (const [month, v] of spreadByMonth(toDo[i]!, p.window, dataDate, p.curve)) {
          const w = work.get(keyOf(p.source, month));
          if (w) w.gross = decimal.add(w.gross, v);
          else work.set(keyOf(p.source, month), { basis: "planned", source: p.source, month, gross: v });
        }
        for (const [month, v] of spreadByMonth(toDoCost[i]!, p.window, dataDate, p.curve)) {
          const c = costs.get(keyOf(p.source, month));
          if (c) c.amount = decimal.add(c.amount, v);
          else costs.set(keyOf(p.source, month), { source: p.source, month, amount: v });
        }
      }
    }
    const futureWork: ForecastWork[] = [
      { basis: "measured_not_billed", source: { kind: "measured" }, month: currentMonth, gross: measuredNotBilled },
      { basis: "planned", source: { kind: "reported" }, month: currentMonth, gross: reportedNotMeasured },
      ...work.values(),
    ];
    const future = futureWork.filter((w) => decimal.cmp(decimal.round(w.gross, 0), "0") !== 0); // No line for less than a rupee of work.

    const forecastBills: ForecastBill[] = ledger.bills
      .filter((b) => b.status === "claimed" || b.status === "certified")
      .map((b) => ({
        id: b.id,
        number: b.number,
        status: b.status as "claimed" | "certified",
        billDate: b.billDate,
        claimedOn: b.claimedOn,
        certifiedOn: b.certifiedOn,
        terms: paymentTerms.parse(b.terms),
        thisBill: b.thisBillCertified ?? b.thisBillClaimed,
        retention: b.retention,
        retentionReleased: b.retentionReleased,
        advanceRecovery: b.advanceRecovery,
        netPayable: b.netPayable,
        received: b.received,
      }));
    const currentTerms = ledger.currentTerms ? paymentTerms.parse(ledger.currentTerms) : null;
    const lines = cashForecast({ dataDate, completion, currentTerms, bills: forecastBills, work: future, outflow: [...costs.values()] });

    const inflow = Object.fromEntries(FORECAST_BASES.map((b) => [b, decimal.sum(lines.filter((l) => l.direction === "in" && l.basis === b).map((l) => l.amount))])) as Record<ForecastBasis, string>;
    return {
      dataDate,
      completion,
      completionSource: ledger.completionSource ?? "today",
      currentTerms,
      totals: { inflow, outflow: decimal.sum(lines.filter((l) => l.direction === "out").map((l) => l.amount)) },
      activities,
      lines,
    };
  }
}

/** Link weights have at most 4 decimals: as whole ten-thousandths. */
const weightUnits = (w: string) => Number(decimal.round(decimal.mul(w, "10000"), 0));

/** An amount split in proportion to whole-number weights; the last part takes the rounding, so the parts add up exactly. */
function splitByWeight(amount: string, weights: number[]): string[] {
  const total = weights.reduce((s, w) => s + w, 0);
  const parts = weights.slice(0, -1).map((w) => decimal.fraction(amount, w, total));
  return [...parts, decimal.sub(amount, decimal.sum(parts))];
}
