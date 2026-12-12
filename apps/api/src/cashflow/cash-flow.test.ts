import { describe, expect, it } from "vitest";
import { cashFlow, type ForecastAmount } from "./cash-flow";

const m = (o: Record<string, string>) => new Map(Object.entries(o));

describe("cash flow", () => {
  // Plan: 100 a month, Jan to Apr 2026. Received 80 in Jan, 70 in Feb and 5 so far in March. Today is 10 March.
  const lines: ForecastAmount[] = [
    { direction: "in", month: "2026-03", basis: "certified", amount: "60" },
    { direction: "in", month: "2026-04", basis: "billed", amount: "50.5" },
    { direction: "in", month: "2026-04", basis: "planned", amount: "40" },
    { direction: "in", month: "2026-06", basis: "planned", amount: "30" },
    { direction: "out", month: "2026-03", basis: "planned", amount: "45" },
    { direction: "out", month: "2026-04", basis: "planned", amount: "50" },
  ];
  const flow = {
    inflow: { baseline: m({ "2026-01": "100", "2026-02": "100", "2026-03": "100", "2026-04": "100" }), actual: m({ "2026-01": "80", "2026-02": "70", "2026-03": "5" }), cash: m({ "2026-01": "80", "2026-02": "70", "2026-03": "5" }) },
    outflow: { baseline: m({ "2026-01": "50", "2026-02": "50", "2026-03": "50", "2026-04": "50" }), actual: m({ "2026-02": "60" }), cash: m({ "2026-02": "60" }) },
    lines,
    asOf: "2026-03-10",
  };

  it("forecasts closed months as received, then the forecast lines by month, exactly", () => {
    const r = cashFlow({ ...flow, granularity: "month", fyStartMonth: 4 });
    expect(r.periods.map((p) => [p.label, p.inflow.baseline, p.inflow.actual, p.inflow.forecast])).toEqual([
      ["Jan 2026", "100", "80", "80"],
      ["Feb 2026", "100", "70", "70"],
      // Received so far this month plus what is still expected in it.
      ["Mar 2026", "100", "5", "65"],
      ["Apr 2026", "100", null, "90.5"],
      ["May 2026", "0", null, "0"],
      ["Jun 2026", "0", null, "30"],
    ]);
    expect(r.periods.at(-1)!.inflow).toMatchObject({ baselineCum: "400", forecastCum: "335.5", actualCum: null });
    expect(r.periods[2]!.inflow.actualCum).toBe("155");
  });

  it("splits the forecast of each period by what it rests on", () => {
    const r = cashFlow({ ...flow, granularity: "month", fyStartMonth: 4 });
    expect(r.periods[2]!.inflowForecastByBasis).toEqual({ actual: "5", certified: "60", billed: "0", measured_not_billed: "0", planned: "0" });
    expect(r.periods[3]!.inflowForecastByBasis).toEqual({ actual: "0", certified: "0", billed: "50.5", measured_not_billed: "0", planned: "40" });
  });

  it("gives net cash as inflow minus outflow", () => {
    const r = cashFlow({ ...flow, granularity: "month", fyStartMonth: 4 });
    expect(r.periods.map((p) => p.net.actual)).toEqual(["80", "10", "5", null, null, null]);
    expect(r.periods.map((p) => p.net.forecast)).toEqual(["80", "10", "20", "40.5", "0", "30"]);
    expect(r.periods[1]!.net.actualCum).toBe("90");
  });

  it("follows the chosen actual basis for the actual row, while the forecast stays on cash", () => {
    const r = cashFlow({ ...flow, inflow: { ...flow.inflow, actual: m({ "2026-01": "120" }) }, granularity: "month", fyStartMonth: 4 });
    expect(r.periods.map((p) => p.inflow.actual)).toEqual(["120", "0", "0", null, null, null]);
    expect(r.periods[0]!.inflow.forecast).toBe("80");
  });

  it("groups months into financial-year quarters and years (April to March)", () => {
    const q = cashFlow({ ...flow, granularity: "quarter", fyStartMonth: 4 });
    expect(q.periods.map((p) => [p.label, p.inflow.baseline, p.inflow.actual, p.inflow.forecast])).toEqual([
      ["Q4 FY 2025-26", "300", "155", "215"],
      ["Q1 FY 2026-27", "100", null, "120.5"],
    ]);
    const y = cashFlow({ ...flow, granularity: "year", fyStartMonth: 4 });
    expect(y.periods.map((p) => [p.label, p.inflow.baseline, p.inflow.forecast])).toEqual([
      ["FY 2025-26", "300", "215"],
      ["FY 2026-27", "100", "120.5"],
    ]);
  });

  it("groups by calendar quarter and year when the year starts in January", () => {
    const q = cashFlow({ ...flow, granularity: "quarter", fyStartMonth: 1 });
    expect(q.periods.map((p) => [p.label, p.inflow.baseline])).toEqual([
      ["Q1 2026", "300"],
      ["Q2 2026", "100"],
    ]);
    expect(cashFlow({ ...flow, granularity: "year", fyStartMonth: 1 }).periods.map((p) => p.label)).toEqual(["2026"]);
  });
});
