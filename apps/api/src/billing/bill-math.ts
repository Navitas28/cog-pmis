/**
 * Running bill arithmetic (domain model 13, ADR 0013): valuing cumulative quantities, capping claims at approved
 * quantities, bill totals with deductions, and retention release dates. Pure functions on exact decimal strings.
 */
import { decimal, type PaymentTerms, type RetentionReleaseEvent } from "@pmis/shared";
import { type RateHistory, rateOn } from "../variations/item-terms";

/** An approved measurement as billing sees it: its date and signed quantity. */
export interface MeasuredWork {
  date: string;
  quantity: string;
}

/**
 * Amount of a cumulative quantity on a bill line. Measured work is taken first in, first out, each measurement at the
 * rate in force on its date; a correction (negative measurement) comes off the latest work. Quantity beyond the
 * measurements is valued at the rate in force on `onDate` (the bill's measured-up-to date). Rounded to the paisa.
 */
export function valueOfQuantity(measured: MeasuredWork[], rates: RateHistory, quantity: string, onDate: string): string {
  const layers: { date: string; quantity: string }[] = [];
  for (const m of [...measured].sort((a, b) => a.date.localeCompare(b.date))) {
    if (decimal.cmp(m.quantity, "0") >= 0) {
      layers.push({ ...m });
      continue;
    }
    let take = decimal.neg(m.quantity);
    while (decimal.cmp(take, "0") > 0 && layers.length) {
      const last = layers[layers.length - 1]!;
      if (decimal.cmp(last.quantity, take) > 0) {
        last.quantity = decimal.sub(last.quantity, take);
        take = "0";
      } else {
        take = decimal.sub(take, last.quantity);
        layers.pop();
      }
    }
  }
  let left = quantity;
  const parts: string[] = [];
  for (const l of layers) {
    if (decimal.cmp(left, "0") <= 0) break;
    const q = decimal.cmp(l.quantity, left) < 0 ? l.quantity : left;
    parts.push(decimal.mul(q, rateOn(rates, l.date) ?? "0"));
    left = decimal.sub(left, q);
  }
  if (decimal.cmp(left, "0") > 0) parts.push(decimal.mul(left, rateOn(rates, onDate) ?? "0"));
  return decimal.round(decimal.sum(parts), 2);
}

/**
 * Default up-to-date claims for the allocations of one item: what is measured, but never more than the item's
 * approved quantity in total (pending variation quantity is never billed). What earlier bills certified is kept
 * first (as far as it is still measured), then the rest of the approved quantity is filled in allocation order.
 */
export function defaultClaims(measured: string[], approvedQuantity: string, previous: string[] = []): string[] {
  const min = (a: string, b: string) => (decimal.cmp(a, b) <= 0 ? a : b);
  const pos = (a: string) => (decimal.cmp(a, "0") > 0 ? a : "0");
  let left = pos(approvedQuantity);
  const base = measured.map((m, i) => {
    const keep = min(min(pos(m), pos(previous[i] ?? "0")), left);
    left = decimal.sub(left, keep);
    return keep;
  });
  return measured.map((m, i) => {
    const more = min(decimal.sub(pos(m), base[i]!), left);
    left = decimal.sub(left, more);
    return decimal.add(base[i]!, more);
  });
}

export interface BillTotals {
  /** Cumulative gross amount of this bill (certified once certified, else claimed). */
  upToDate: string;
  /** Up-to-date certified amount of the previous bill. */
  previous: string;
  thisBill: string;
  retention: string;
  advanceRecovery: string;
  netPayable: string;
}

/**
 * Totals of one bill from its gross up-to-date amount and the previous bill's: this bill is the difference, so a
 * customer correction on an earlier bill flows through. Retention is held on this bill's amount (and given back when
 * it is negative); advance recovery is a percentage of a positive bill amount, up to what is left of the advance.
 */
export function billTotals(a: { upToDate: string; previous: string; terms: PaymentTerms; advanceRecoveredBefore: string }): BillTotals {
  const thisBill = decimal.sub(a.upToDate, a.previous);
  const retention = decimal.percentOf(thisBill, a.terms.retentionPercent);
  const advanceLeft = decimal.sub(a.terms.advanceAmount, a.advanceRecoveredBefore);
  let advanceRecovery = "0";
  if (decimal.cmp(thisBill, "0") > 0 && decimal.cmp(advanceLeft, "0") > 0) {
    const due = decimal.percentOf(thisBill, a.terms.advanceRecoveryPercent);
    advanceRecovery = decimal.cmp(due, advanceLeft) <= 0 ? due : advanceLeft;
  }
  return { upToDate: decimal.norm(a.upToDate), previous: decimal.norm(a.previous), thisBill, retention, advanceRecovery, netPayable: decimal.sub(decimal.sub(thisBill, retention), advanceRecovery) };
}

export interface RetentionRelease {
  event: RetentionReleaseEvent;
  /** Percent of the retention held. */
  percent: string;
  amount: string;
  /** Null while the completion date is not known. */
  date: string | null;
}

/**
 * When the retention held on a bill comes back: each tranche of the terms at completion, or at completion plus the
 * defect liability period. The last tranche takes the rounding, so tranches add up to the retention exactly.
 */
export function retentionReleases(retention: string, terms: PaymentTerms, completion: string | null): RetentionRelease[] {
  let left = retention;
  return terms.retentionRelease.map((t, i) => {
    const amount = i === terms.retentionRelease.length - 1 ? left : decimal.percentOf(retention, t.percent);
    left = decimal.sub(left, amount);
    const date = completion === null ? null : t.event === "completion" ? completion : addMonths(completion, terms.defectLiabilityMonths);
    return { event: t.event, percent: t.percent, amount, date };
  });
}

/** Same day n months later, kept to the month's last day (31 January + 1 month = 28 or 29 February). */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const i = y * 12 + (m - 1) + n;
  const year = Math.floor(i / 12);
  const month = (i % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** The day a certified bill is due: certification plus the credit days copied to the bill. */
export function dueDate(certifiedOn: string, terms: Pick<PaymentTerms, "creditDays">): string {
  const d = new Date(`${certifiedOn}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + terms.creditDays);
  return d.toISOString().slice(0, 10);
}

/** Bill line order: by item code (1.2 before 1.10), then along the chainage, then by location name. */
export function billLineOrder<T extends { code: string; fromChainage: string | null; locationName: string }>(rows: T[]): T[] {
  const num = { numeric: true } as const;
  return [...rows].sort(
    (a, b) =>
      a.code.localeCompare(b.code, undefined, num) ||
      (a.fromChainage === null ? -1 : 0) - (b.fromChainage === null ? -1 : 0) ||
      Number(a.fromChainage ?? 0) - Number(b.fromChainage ?? 0) ||
      a.locationName.localeCompare(b.locationName, undefined, num),
  );
}

/** A bill's retention tranches less what was already received of it, which counts against the first tranches first. */
export function retentionLeft(retention: string, released: string, terms: PaymentTerms, completion: string | null): RetentionRelease[] {
  let back = released;
  return retentionReleases(retention, terms, completion).map((r) => {
    if (decimal.cmp(r.amount, "0") <= 0 || decimal.cmp(back, "0") <= 0) return r;
    const take = decimal.cmp(back, r.amount) < 0 ? back : r.amount;
    back = decimal.sub(back, take);
    return { ...r, amount: decimal.sub(r.amount, take) };
  });
}

/**
 * Spreads an amount of retention received over the bills it is held on: every bill's first tranche (completion), oldest
 * bill first, before any bill's next one, so what the forecast still expects falls due when it should.
 */
export function allocateRetention(bills: { id: string; retention: string; released: string; terms: PaymentTerms }[], amount: string): { billId: string; amount: string }[] {
  const tranches = bills.map((b) => ({ id: b.id, left: retentionLeft(b.retention, b.released, b.terms, null).map((r) => r.amount) }));
  const out = new Map<string, string>();
  let left = amount;
  const count = Math.max(0, ...tranches.map((t) => t.left.length));
  for (let i = 0; i < count; i++) {
    for (const t of tranches) {
      const open = t.left[i];
      if (open === undefined || decimal.cmp(open, "0") <= 0 || decimal.cmp(left, "0") <= 0) continue;
      const take = decimal.cmp(left, open) < 0 ? left : open;
      out.set(t.id, decimal.add(out.get(t.id) ?? "0", take));
      left = decimal.sub(left, take);
    }
  }
  return [...out].map(([billId, amount]) => ({ billId, amount }));
}
