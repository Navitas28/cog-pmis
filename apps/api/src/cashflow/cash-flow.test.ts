import { describe, expect, it } from "vitest";
import { cashFlow } from "./cash-flow";

const m = (o: Record<string, number>) => new Map(Object.entries(o));

describe("cash flow", () => {
  // Plan: 100 a month, Jan to Apr 2026. Received 80 in Jan and 70 in Feb. Today is 10 March.
  const flow = {
    inflow: { baseline: m({ "2026-01": 100, "2026-02": 100, "2026-03": 100, "2026-04": 100 }), actual: m({ "2026-01": 80, "2026-02": 70 }) },
    outflow: { baseline: m({ "2026-01": 50, "2026-02": 50, "2026-03": 50, "2026-04": 50 }), actual: m({ "2026-02": 60 }) },
    asOf: "2026-03-10",
  };

  it("forecasts closed months as actual and re-spreads the rest over the remaining plan", () => {
    const r = cashFlow({ ...flow, granularity: "month", fyStartMonth: 4 });
    expect(r.periods.map((p) => [p.label, p.inflow.baseline, p.inflow.actual, p.inflow.forecast])).toEqual([
      ["Jan 2026", 100, 80, 80],
      ["Feb 2026", 100, 70, 70],
      // 250 still to come over March and April, in the plan's proportions.
      ["Mar 2026", 100, 0, 125],
      ["Apr 2026", 100, null, 125],
    ]);
    expect(r.periods.at(-1)!.inflow).toMatchObject({ baselineCum: 400, forecastCum: 400, actualCum: null });
    expect(r.periods[1]!.inflow.actualCum).toBe(150);
  });

  it("gives net cash as inflow minus outflow", () => {
    const r = cashFlow({ ...flow, granularity: "month", fyStartMonth: 4 });
    expect(r.periods.map((p) => p.net.actual)).toEqual([80, 10, 0, null]);
    expect(r.periods.map((p) => p.net.baseline)).toEqual([50, 50, 50, 50]);
    // Outflow: 140 still to pay over March and April.
    expect(r.periods.map((p) => p.net.forecast)).toEqual([80, 10, 55, 55]);
    expect(r.periods[1]!.net.actualCum).toBe(90);
  });

  it("groups months into financial-year quarters and years (April to March)", () => {
    const q = cashFlow({ ...flow, granularity: "quarter", fyStartMonth: 4 });
    expect(q.periods.map((p) => [p.label, p.inflow.baseline, p.inflow.actual, p.inflow.forecast])).toEqual([
      ["Q4 FY 2025-26", 300, 150, 275],
      ["Q1 FY 2026-27", 100, null, 125],
    ]);
    const y = cashFlow({ ...flow, granularity: "year", fyStartMonth: 4 });
    expect(y.periods.map((p) => [p.label, p.inflow.baseline, p.inflow.forecast])).toEqual([
      ["FY 2025-26", 300, 275],
      ["FY 2026-27", 100, 125],
    ]);
  });

  it("groups by calendar quarter and year when the year starts in January", () => {
    const q = cashFlow({ ...flow, granularity: "quarter", fyStartMonth: 1 });
    expect(q.periods.map((p) => [p.label, p.inflow.baseline])).toEqual([
      ["Q1 2026", 300],
      ["Q2 2026", 100],
    ]);
    expect(cashFlow({ ...flow, granularity: "year", fyStartMonth: 1 }).periods.map((p) => p.label)).toEqual(["2026"]);
  });

  it("spreads what is still due over the next three months when the plan has already ended", () => {
    const r = cashFlow({
      inflow: { baseline: m({ "2026-01": 100 }), actual: m({ "2026-01": 40 }) },
      outflow: { baseline: m({}), actual: m({}) },
      asOf: "2026-03-05",
      granularity: "month",
      fyStartMonth: 4,
    });
    expect(r.periods.map((p) => [p.label, p.inflow.forecast])).toEqual([
      ["Jan 2026", 40],
      ["Feb 2026", 0],
      ["Mar 2026", 20],
      ["Apr 2026", 20],
      ["May 2026", 20],
    ]);
  });

  it("forecasts nothing more once actuals reach the plan", () => {
    const r = cashFlow({
      inflow: { baseline: m({ "2026-01": 100, "2026-02": 100 }), actual: m({ "2026-01": 250 }) },
      outflow: { baseline: m({}), actual: m({}) },
      asOf: "2026-02-01",
      granularity: "month",
      fyStartMonth: 4,
    });
    expect(r.periods.map((p) => p.inflow.forecast)).toEqual([250, 0]);
  });
});
