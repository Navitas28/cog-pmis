/**
 * What is left to bill and to spend per allocation (ADR 0015), the input of a cash forecast's future bills and costs.
 * Exact decimal strings throughout.
 *
 * To bill, never more than the item's approved quantity (pending variation quantity is never billed, ADR 0012),
 * filled with the strongest evidence first:
 * - measured not billed: approved measurements beyond the quantity on the last bill sent to the customer, valued as
 *   the next bill will value them (each measurement at the rate in force on its date);
 * - reported not measured: reported progress beyond what is measured or billed, at today's rate;
 * - to do: the rest of the allocation, at today's rate.
 * To spend: the budget cost of the allocation's work not reported yet.
 */
import { decimal } from "@pmis/shared";
import { type MeasuredWork, valueOfQuantity } from "../billing/bill-math";
import { type RateHistory, rateOn } from "../variations/item-terms";

export interface AllocationWork {
  allocationId: string;
  boqItemId: string;
  quantity: string;
  /** Reported progress quantity. */
  reported: string;
  /** Approved measurements up to today. */
  measured: MeasuredWork[];
  /** Up-to-date quantity of the last bill sent to the customer: certified once certified, else claimed. */
  billed: string;
}

export interface ItemBasis {
  /** Null when the item cannot be billed (proposed on a pending variation, or cancelled). */
  approvedQuantity: string | null;
  rates: RateHistory;
  budgetRate: string;
}

export interface Remaining {
  measuredNotBilled: string;
  reportedNotMeasured: string;
  toDo: string;
  toDoCost: string;
}

const atLeastZero = (a: string) => (decimal.cmp(a, "0") > 0 ? a : "0");
const smaller = (a: string, b: string) => (decimal.cmp(a, b) <= 0 ? a : b);
const largest = (...v: string[]) => v.reduce((m, x) => (decimal.cmp(x, m) > 0 ? x : m));

export function remainingWork(items: Map<string, ItemBasis>, allocations: AllocationWork[], dataDate: string): Map<string, Remaining> {
  const out = new Map<string, Remaining>();
  const left = new Map<string, string>();
  for (const a of allocations) {
    const item = items.get(a.boqItemId);
    if (!left.has(a.boqItemId)) left.set(a.boqItemId, item?.approvedQuantity ?? "0");
    left.set(a.boqItemId, decimal.sub(left.get(a.boqItemId)!, a.billed));
    const done = largest(a.reported, "0");
    out.set(a.allocationId, { measuredNotBilled: "0", reportedNotMeasured: "0", toDo: "0", toDoCost: decimal.round(decimal.mul(atLeastZero(decimal.sub(a.quantity, done)), item?.budgetRate ?? "0"), 2) });
  }
  /** Takes up to `want` of the item's quantity left to bill. */
  const take = (itemId: string, want: string) => {
    const q = smaller(atLeastZero(want), atLeastZero(left.get(itemId) ?? "0"));
    left.set(itemId, decimal.sub(left.get(itemId) ?? "0", q));
    return q;
  };
  const measuredOf = (a: AllocationWork) => decimal.sum(a.measured.map((m) => m.quantity));
  const rateNow = (a: AllocationWork) => rateOn(items.get(a.boqItemId)?.rates ?? { baseRate: null, rateChanges: [] }, dataDate) ?? "0";

  for (const a of allocations) {
    const q = take(a.boqItemId, decimal.sub(measuredOf(a), a.billed));
    if (decimal.cmp(q, "0") === 0) continue;
    const rates = items.get(a.boqItemId)!.rates;
    out.get(a.allocationId)!.measuredNotBilled = decimal.sub(valueOfQuantity(a.measured, rates, decimal.add(a.billed, q), dataDate), valueOfQuantity(a.measured, rates, a.billed, dataDate));
  }
  for (const a of allocations) {
    const q = take(a.boqItemId, decimal.sub(a.reported, largest(measuredOf(a), a.billed)));
    out.get(a.allocationId)!.reportedNotMeasured = decimal.round(decimal.mul(q, rateNow(a)), 2);
  }
  for (const a of allocations) {
    const q = take(a.boqItemId, decimal.sub(a.quantity, largest(a.reported, measuredOf(a), a.billed)));
    out.get(a.allocationId)!.toDo = decimal.round(decimal.mul(q, rateNow(a)), 2);
  }
  return out;
}
