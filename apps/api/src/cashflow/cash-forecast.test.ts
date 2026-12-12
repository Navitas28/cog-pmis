import { DEFAULT_PAYMENT_TERMS, type PaymentTerms } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { cashForecast, type ForecastBill } from "./cash-forecast";

const TERMS: PaymentTerms = { ...DEFAULT_PAYMENT_TERMS, certificationDays: 10, creditDays: 30, retentionPercent: "5" };
const bill = (b: Partial<ForecastBill>): ForecastBill => ({
  id: "b1",
  number: 1,
  status: "certified",
  billDate: "2026-01-03",
  claimedOn: "2026-01-04",
  certifiedOn: "2026-01-13",
  terms: TERMS,
  thisBill: "100000",
  retention: "5000",
  advanceRecovery: "0",
  netPayable: "95000",
  received: "0",
  ...b,
});
const base = { dataDate: "2026-03-10", completion: "2026-08-31", currentTerms: TERMS, bills: [] as ForecastBill[], work: [], outflow: [] };

describe("cash forecast", () => {
  it("expects what is outstanding on a certified bill on its due date, and an overdue bill today", () => {
    const lines = cashForecast({
      ...base,
      bills: [
        bill({ id: "b1", certifiedOn: "2026-01-13", received: "45000" }),
        bill({ id: "b2", number: 2, certifiedOn: "2026-03-01", thisBill: "20000", retention: "1000", netPayable: "19000" }),
      ],
    }).filter((l) => l.kind === "bill");
    expect(lines.map((l) => [l.billId, l.basis, l.date, l.overdue, l.amount])).toEqual([
      // Due 12 February: 50,000 still to come, expected today.
      ["b1", "certified", "2026-03-10", true, "50000"],
      ["b2", "certified", "2026-03-31", false, "19000"],
    ]);
    expect(lines[1]).toMatchObject({ certificationDate: "2026-03-01", terms: "bill", creditDays: 30, gross: "20000", retention: "1000" });
  });

  it("leaves a certified bill received in full out", () => {
    expect(cashForecast({ ...base, bills: [bill({ received: "95000" })] }).filter((l) => l.kind === "bill")).toEqual([]);
  });

  it("dates a bill sent to the customer at its claim plus the bill's certification days plus its credit days", () => {
    const terms = { ...TERMS, certificationDays: 5, creditDays: 20 };
    const [line] = cashForecast({ ...base, bills: [bill({ status: "claimed", claimedOn: "2026-03-08", certifiedOn: null, terms })] }).filter((l) => l.kind === "bill");
    expect(line).toMatchObject({ basis: "billed", certificationDate: "2026-03-13", date: "2026-04-02", overdue: false, amount: "95000", certificationDays: 5, creditDays: 20 });
    // Certification already late: expected from today.
    const [late] = cashForecast({ ...base, bills: [bill({ status: "claimed", claimedOn: "2026-02-01", certifiedOn: null, terms })] }).filter((l) => l.kind === "bill");
    expect(late).toMatchObject({ certificationDate: "2026-03-10", date: "2026-03-30", overdue: true });
  });

  it("bills future work at the end of its month under the contract's current terms, less retention and advance recovery", () => {
    const terms = { ...TERMS, advanceAmount: "15000", advanceRecoveryPercent: "10" };
    const lines = cashForecast({
      ...base,
      currentTerms: terms,
      // 5,000 of the advance was recovered on bill 1, so 10,000 is left.
      bills: [bill({ advanceRecovery: "5000", received: "95000" })],
      work: [
        { basis: "measured_not_billed", source: { kind: "measured" }, month: "2026-03", gross: "40000" },
        { basis: "planned", source: { kind: "activity", activityId: "a1" }, month: "2026-04", gross: "100000" },
      ],
    }).filter((l) => l.kind === "future_bill");
    expect(lines.map((l) => [l.basis, l.billDate, l.certificationDate, l.date, l.gross, l.retention, l.advanceRecovery, l.amount])).toEqual([
      ["measured_not_billed", "2026-03-31", "2026-04-10", "2026-05-10", "40000", "2000", "4000", "34000"],
      // Only 6,000 of the advance is left to recover.
      ["planned", "2026-04-30", "2026-05-10", "2026-06-09", "100000", "5000", "6000", "89000"],
    ]);
    expect(lines[1]).toMatchObject({ terms: "contract", source: { kind: "activity", activityId: "a1" }, workMonth: "2026-04" });
  });

  it("moves future bills, not past ones, when the contract's credit days change", () => {
    const input = { ...base, bills: [bill({ status: "claimed", claimedOn: "2026-03-08", certifiedOn: null })], work: [{ basis: "planned" as const, source: { kind: "unscheduled" as const }, month: "2026-05", gross: "1000" }] };
    const before = cashForecast(input);
    const after = cashForecast({ ...input, currentTerms: { ...TERMS, creditDays: 45 } });
    const dateOf = (lines: typeof before, kind: string) => lines.find((l) => l.kind === kind)!.date;
    expect(dateOf(after, "bill")).toBe(dateOf(before, "bill"));
    expect(dateOf(before, "future_bill")).toBe("2026-07-10");
    expect(dateOf(after, "future_bill")).toBe("2026-07-25");
  });

  it("releases retention of each bill on its release dates, with the basis of the bill it was held on", () => {
    const lines = cashForecast({
      ...base,
      bills: [bill({ received: "95000" }), bill({ id: "b2", number: 2, status: "claimed", certifiedOn: null, claimedOn: "2026-03-05", retention: "1001" })],
      work: [{ basis: "planned", source: { kind: "unscheduled" }, month: "2026-04", gross: "20000" }],
    }).filter((l) => l.kind === "retention_release");
    expect(lines.map((l) => [l.basis, l.billId, l.date, l.amount])).toEqual([
      ["certified", "b1", "2026-08-31", "2500"],
      ["billed", "b2", "2026-08-31", "500.5"],
      ["planned", null, "2026-08-31", "500"],
      ["certified", "b1", "2027-08-31", "2500"],
      ["billed", "b2", "2027-08-31", "500.5"],
      ["planned", null, "2027-08-31", "500"],
    ]);
  });

  it("never releases retention of a bill not made yet before that bill is paid", () => {
    // Completion is already behind us: retention on the bill at the end of April comes back when that bill is paid.
    const lines = cashForecast({ ...base, completion: "2026-03-01", work: [{ basis: "planned", source: { kind: "unscheduled" }, month: "2026-04", gross: "20000" }] });
    const paid = lines.find((l) => l.kind === "future_bill")!.date;
    expect(lines.filter((l) => l.kind === "retention_release").map((l) => [l.date, l.amount])).toEqual([
      [paid, "500"],
      ["2027-03-01", "500"],
    ]);
  });

  it("forecasts outflow in the month the work is planned, never before today", () => {
    const lines = cashForecast({ ...base, outflow: [{ source: { kind: "activity", activityId: "a1" }, month: "2026-03", amount: "700" }, { source: { kind: "activity", activityId: "a1" }, month: "2026-04", amount: "300" }] }).filter((l) => l.direction === "out");
    expect(lines.map((l) => [l.basis, l.kind, l.date, l.amount])).toEqual([
      ["planned", "work_cost", "2026-03-31", "700"],
      ["planned", "work_cost", "2026-04-30", "300"],
    ]);
  });

  it("lists lines in date order", () => {
    const lines = cashForecast({ ...base, bills: [bill({ certifiedOn: "2026-03-01" })], work: [{ basis: "planned", source: { kind: "unscheduled" }, month: "2026-03", gross: "10" }] });
    const dates = lines.map((l) => l.date);
    expect(dates).toEqual([...dates].sort());
  });
});
