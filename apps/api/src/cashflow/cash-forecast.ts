/**
 * Cash forecast lines (domain model 13.1, ADR 0015): when each amount still to come is expected in cash, and what it
 * rests on. Pure functions on exact decimal strings and ISO dates; nothing is floating point.
 *
 * Inflow:
 * - A certified bill: what is outstanding (net payable minus receipts) on its due date, certification plus the
 *   bill's copied credit days. Basis certified.
 * - A bill sent to the customer: its net payable at the claim date plus the bill's copied certification days plus its
 *   credit days. Basis billed.
 * - Future bills (work measured but not billed, work reported but not measured, work still to do on its projected
 *   dates): billed at the end of the month the work is in, under the contract's current terms, less retention and
 *   advance recovery. Basis measured not billed or planned.
 * - Retention comes back in its release tranches at completion and at the end of the defect liability period, with
 *   the basis of the bills it was held on.
 * A date already past (an overdue receipt, a late certificate) is expected today and flagged overdue.
 *
 * Outflow: the cost of work still to do, in the month it is projected (no vendor terms yet, see docs/shortcuts.md).
 */
import { decimal, FORECAST_BASES, type ForecastBasis, type PaymentTerms, type RetentionReleaseEvent } from "@pmis/shared";
import { retentionLeft, retentionReleases } from "../billing/bill-math";

/** A bill sent to the customer or certified, as its record keeps it (BillsService.ledger). */
export interface ForecastBill {
  id: string;
  number: number;
  status: "claimed" | "certified";
  billDate: string;
  claimedOn: string | null;
  certifiedOn: string | null;
  /** Terms copied to the bill when it was made. */
  terms: PaymentTerms;
  /** This bill's gross amount: certified once certified, else claimed. */
  thisBill: string;
  retention: string;
  /** Of that retention, what has been received back. */
  retentionReleased?: string;
  advanceRecovery: string;
  netPayable: string;
  received: string;
}

/** Where future work in a forecast comes from. */
export type WorkSource =
  /** Approved measurements beyond the last bill. */
  | { kind: "measured" }
  /** Reported progress beyond what is measured. */
  | { kind: "reported" }
  /** Work still to do on a schedule activity, over its projected dates. */
  | { kind: "activity"; activityId: string }
  /** Work still to do that no dated activity plans: spread from today to completion. */
  | { kind: "unscheduled" };

/** Gross value of work to be billed on the bill at the end of `month` ("YYYY-MM"). */
export interface ForecastWork {
  basis: Extract<ForecastBasis, "measured_not_billed" | "planned">;
  source: WorkSource;
  month: string;
  gross: string;
}

/** Cost of work to be paid in `month`. */
export interface ForecastCost {
  source: WorkSource;
  month: string;
  amount: string;
}

export interface CashForecastInput {
  /** Today at the site. Nothing is expected before it. */
  dataDate: string;
  /** Projected completion of the project, for retention released at completion. */
  completion: string;
  /** The contract's current terms, for bills not made yet. Null without a customer contract. */
  currentTerms: PaymentTerms | null;
  /** Bills sent to the customer or certified, oldest first. */
  bills: ForecastBill[];
  work: ForecastWork[];
  outflow: ForecastCost[];
}

export type ForecastLineKind = "bill" | "future_bill" | "retention_release" | "work_cost";

export interface ForecastLine {
  direction: "in" | "out";
  basis: ForecastBasis;
  kind: ForecastLineKind;
  source: WorkSource | null;
  billId: string | null;
  billNumber: number | null;
  /** Month the work of a future bill or a cost is in. */
  workMonth: string | null;
  billDate: string | null;
  certificationDate: string | null;
  /** For a retention release: the event it is released on. */
  releaseEvent: RetentionReleaseEvent | null;
  /** When the cash is expected. */
  date: string;
  /** The expected date had already passed, so the line is expected today. */
  overdue: boolean;
  /** Whose terms apply: the bill's copied terms, or the contract's current terms for bills not made yet. */
  terms: "bill" | "contract" | null;
  certificationDays: number | null;
  creditDays: number | null;
  gross: string;
  retention: string;
  advanceRecovery: string;
  /** Received so far against the bill. */
  received: string;
  /** Cash expected on the date. */
  amount: string;
}

const DAY = 86_400_000;
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}
/** Last day of a month "YYYY-MM". */
export function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
const later = (a: string, b: string) => (a > b ? a : b);
const isZero = (a: string) => decimal.cmp(a, "0") === 0;

export function cashForecast(input: CashForecastInput): ForecastLine[] {
  const { dataDate } = input;
  const lines: ForecastLine[] = [];
  const blank = { source: null, billId: null, billNumber: null, workMonth: null, billDate: null, certificationDate: null, releaseEvent: null, received: "0", advanceRecovery: "0", retention: "0" } as const;
  /** Expected on `date`, or today when it has passed. */
  const when = (date: string) => ({ date: later(date, dataDate), overdue: date < dataDate });

  for (const b of input.bills) {
    const certified = b.status === "certified";
    const basis: ForecastBasis = certified ? "certified" : "billed";
    const terms = { terms: "bill" as const, certificationDays: b.terms.certificationDays, creditDays: b.terms.creditDays };
    // A certificate is a fact; a certificate still to come is expected, and today at the earliest.
    const certification = certified ? { date: b.certifiedOn!, overdue: false } : when(addDays(b.claimedOn ?? b.billDate, b.terms.certificationDays));
    const outstanding = decimal.sub(b.netPayable, b.received);
    if (decimal.cmp(outstanding, "0") > 0) {
      const cash = when(addDays(certification.date, b.terms.creditDays));
      lines.push({
        ...blank,
        direction: "in",
        basis,
        kind: "bill",
        billId: b.id,
        billNumber: b.number,
        billDate: b.billDate,
        certificationDate: certification.date,
        date: cash.date,
        overdue: cash.overdue || certification.overdue,
        ...terms,
        gross: b.thisBill,
        retention: b.retention,
        advanceRecovery: b.advanceRecovery,
        received: b.received,
        amount: outstanding,
      });
    }
    for (const r of retentionLeft(b.retention, b.retentionReleased ?? "0", b.terms, input.completion)) {
      if (isZero(r.amount)) continue;
      lines.push({ ...blank, direction: "in", basis, kind: "retention_release", billId: b.id, billNumber: b.number, releaseEvent: r.event, ...when(r.date!), ...terms, gross: r.amount, amount: r.amount });
    }
  }

  const terms = input.currentTerms;
  if (terms) {
    let advanceLeft = decimal.sub(terms.advanceAmount, decimal.sum(input.bills.map((b) => b.advanceRecovery)));
    /** Retention held per basis on bills not made yet, and when the last of those bills is paid. */
    const retained = new Map<ForecastBasis, { amount: string; lastPaid: string }>();
    const contract = { terms: "contract" as const, certificationDays: terms.certificationDays, creditDays: terms.creditDays };
    for (const w of [...input.work].sort((a, b) => a.month.localeCompare(b.month) || FORECAST_BASES.indexOf(a.basis) - FORECAST_BASES.indexOf(b.basis))) {
      if (isZero(w.gross)) continue;
      const billDate = later(monthEnd(w.month), dataDate);
      const certificationDate = addDays(billDate, terms.certificationDays);
      const retention = decimal.percentOf(w.gross, terms.retentionPercent);
      let advanceRecovery = "0";
      if (decimal.cmp(w.gross, "0") > 0 && decimal.cmp(advanceLeft, "0") > 0) {
        const due = decimal.percentOf(w.gross, terms.advanceRecoveryPercent);
        advanceRecovery = decimal.cmp(due, advanceLeft) <= 0 ? due : advanceLeft;
        advanceLeft = decimal.sub(advanceLeft, advanceRecovery);
      }
      const paidOn = addDays(certificationDate, terms.creditDays);
      const held = retained.get(w.basis);
      retained.set(w.basis, { amount: decimal.add(held?.amount ?? "0", retention), lastPaid: later(held?.lastPaid ?? paidOn, paidOn) });
      lines.push({
        ...blank,
        direction: "in",
        basis: w.basis,
        kind: "future_bill",
        source: w.source,
        workMonth: w.month,
        billDate,
        certificationDate,
        date: paidOn,
        overdue: false,
        ...contract,
        gross: decimal.norm(w.gross),
        retention,
        advanceRecovery,
        amount: decimal.sub(decimal.sub(w.gross, retention), advanceRecovery),
      });
    }
    for (const [basis, held] of retained) {
      for (const r of retentionReleases(held.amount, terms, input.completion)) {
        if (isZero(r.amount)) continue;
        // Never before the bills it is held on are paid (a bill after completion, or completion already past).
        const date = later(later(r.date!, dataDate), held.lastPaid);
        lines.push({ ...blank, direction: "in", basis, kind: "retention_release", releaseEvent: r.event, date, overdue: false, ...contract, gross: r.amount, amount: r.amount });
      }
    }
  }

  for (const c of input.outflow) {
    if (isZero(c.amount)) continue;
    lines.push({
      ...blank,
      direction: "out",
      basis: "planned",
      kind: "work_cost",
      source: c.source,
      workMonth: c.month,
      date: later(monthEnd(c.month), dataDate),
      overdue: false,
      terms: null,
      certificationDays: null,
      creditDays: null,
      gross: decimal.norm(c.amount),
      amount: decimal.norm(c.amount),
    });
  }

  return lines.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.direction.localeCompare(b.direction) ||
      FORECAST_BASES.indexOf(a.basis) - FORECAST_BASES.indexOf(b.basis) ||
      (a.billNumber ?? Number.MAX_SAFE_INTEGER) - (b.billNumber ?? Number.MAX_SAFE_INTEGER) ||
      (a.workMonth ?? "").localeCompare(b.workMonth ?? ""),
  );
}
