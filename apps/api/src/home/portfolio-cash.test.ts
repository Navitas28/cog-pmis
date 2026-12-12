import { describe, expect, it } from "vitest";
import { portfolioCashFlow, type ProjectCashFlow } from "./portfolio-cash";

const flow = (baseline: string, actual: string | null, forecast = "0") => ({
  baseline,
  baselineCum: "0",
  actual,
  actualCum: null,
  forecast,
  forecastCum: "0",
});
const period = (key: string, inflow: ReturnType<typeof flow>, outflow: ReturnType<typeof flow>) => ({ key, label: key, inflow, outflow });

describe("portfolio cash flow", () => {
  it("adds the projects month by month and runs the cumulative values over the sum", () => {
    const a: ProjectCashFlow = {
      currentMonth: "2026-05",
      periods: [period("2026-04", flow("100", "80"), flow("70", "60")), period("2026-05", flow("100", "90"), flow("70", "75")), period("2026-06", flow("100", null, "120"), flow("70", null, "65"))],
    };
    // Starts after a gap, so July has no project.
    const b: ProjectCashFlow = {
      currentMonth: "2026-05",
      periods: [period("2026-05", flow("50", "40"), flow("30", "20")), period("2026-08", flow("10", null, "5"), flow("5", null, "4"))],
    };
    const out = portfolioCashFlow([a, b]);
    expect(out.currentMonth).toBe("2026-05");
    expect(out.months.map((m) => m.month)).toEqual(["2026-04", "2026-05", "2026-06", "2026-07", "2026-08"]);
    const may = out.months[1]!;
    expect(may).toMatchObject({
      inflowBaseline: "150",
      inflowBaselineCum: "250",
      inflowActual: "130",
      inflowActualCum: "210",
      outflowActual: "95",
      outflowActualCum: "155",
    });
    expect(out.months[2]).toMatchObject({
      inflowActual: null,
      inflowActualCum: null,
      inflowForecast: "120",
      outflowBaselineCum: "240",
    });
    expect(out.months[3]).toMatchObject({
      label: "Jul 2026",
      inflowBaseline: "0",
      inflowBaselineCum: "350",
    });
    expect(out.months[4]).toMatchObject({
      inflowBaselineCum: "360",
      outflowForecastCum: "69",
    });
    expect(out.toDate).toBe(may);
  });

  it("is empty without projects", () => {
    expect(portfolioCashFlow([])).toEqual({
      currentMonth: null,
      months: [],
      toDate: null,
    });
  });
});
