import { describe, expect, it } from "vitest";
import { type AllocationWork, remainingWork } from "./remaining-work";

const item = { approvedQuantity: "100", rates: { baseRate: "1000", rateChanges: [] }, budgetRate: "800" };
const alloc = (a: Partial<AllocationWork>): AllocationWork => ({ allocationId: "a", boqItemId: "i", quantity: "60", reported: "0", measured: [], billed: "0", ...a });

describe("remaining work", () => {
  it("splits an allocation into measured not billed, reported not measured and still to do, valued at the rate in force", () => {
    const r = remainingWork(new Map([["i", item]]), [alloc({ reported: "35", measured: [{ date: "2026-01-31", quantity: "30" }], billed: "20" })], "2026-03-10");
    expect(r.get("a")).toEqual({ measuredNotBilled: "10000", reportedNotMeasured: "5000", toDo: "25000", toDoCost: "20000" });
  });

  it("values measured work at the rate in force on its measurement date, and the rest at today's rate", () => {
    const rates = { baseRate: "1000", rateChanges: [{ effectiveDate: "2026-02-01", rate: "1100" }] };
    const r = remainingWork(new Map([["i", { ...item, rates }]]), [alloc({ reported: "20", measured: [{ date: "2026-01-15", quantity: "10" }, { date: "2026-02-15", quantity: "10" }], billed: "10" })], "2026-03-10");
    expect(r.get("a")).toMatchObject({ measuredNotBilled: "11000", toDo: "44000" });
  });

  it("never forecasts more than the item's approved quantity: measured work first, then reported, then the rest in allocation order", () => {
    // 60 + 60 allocated against 100 approved: 20 more waits on a variation and is never billed.
    const r = remainingWork(
      new Map([["i", item]]),
      [alloc({ allocationId: "a", reported: "10" }), alloc({ allocationId: "b", reported: "50", measured: [{ date: "2026-01-31", quantity: "50" }] })],
      "2026-03-10",
    );
    expect(r.get("b")).toMatchObject({ measuredNotBilled: "50000", toDo: "0" });
    expect(r.get("a")).toMatchObject({ reportedNotMeasured: "10000", toDo: "40000" });
    // Cost follows the work, approved or not.
    expect(r.get("a")!.toDoCost).toBe("40000");
  });

  it("forecasts nothing to bill on items that cannot be billed, and nothing below zero", () => {
    const r = remainingWork(new Map([["i", { ...item, approvedQuantity: null }]]), [alloc({ reported: "70", measured: [{ date: "2026-01-31", quantity: "70" }], billed: "65" })], "2026-03-10");
    expect(r.get("a")).toEqual({ measuredNotBilled: "0", reportedNotMeasured: "0", toDo: "0", toDoCost: "0" });
  });
});
