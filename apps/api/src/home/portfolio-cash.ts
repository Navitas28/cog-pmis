/**
 * Portfolio cash flow vs budget (domain model 19): the monthly cash flow of each project (CashFlowService, domain
 * model 13.1) added up month by month. Inflow is cash received against the baseline's planned value; outflow is cash
 * paid against the baseline's budget cost. Exact decimal strings.
 */
import { decimal } from "@pmis/shared";
import { addMonths, type CashFlowPeriod, monthLabel } from "../cashflow/cash-flow";

export interface PortfolioCashMonth {
  /** "YYYY-MM". */
  month: string;
  label: string;
  inflowBaseline: string;
  inflowBaselineCum: string;
  /** Null for months after the current month. */
  inflowActual: string | null;
  inflowActualCum: string | null;
  inflowForecast: string;
  inflowForecastCum: string;
  outflowBaseline: string;
  outflowBaselineCum: string;
  outflowActual: string | null;
  outflowActualCum: string | null;
  outflowForecast: string;
  outflowForecastCum: string;
}

export interface PortfolioCashFlow {
  /** The latest current month of the projects: actuals run up to it. */
  currentMonth: string | null;
  months: PortfolioCashMonth[];
  /** The current month's row: baseline and actual to date. Null without any cash flow. */
  toDate: PortfolioCashMonth | null;
}

/** One project's monthly cash flow report. */
export interface ProjectCashFlow {
  currentMonth: string;
  periods: Pick<CashFlowPeriod, "key" | "label" | "inflow" | "outflow">[];
}

type Sums = { baseline: string; actual: string | null; forecast: string };


/** Adds the projects' monthly cash flows. Each month sums the projects' values; cumulative values run over the sum. */
export function portfolioCashFlow(projects: ProjectCashFlow[]): PortfolioCashFlow {
  const currentMonth =
    projects
      .map((p) => p.currentMonth)
      .sort()
      .at(-1) ?? null;
  const by = new Map<string, { label: string; inflow: Sums; outflow: Sums }>();
  for (const p of projects) {
    for (const period of p.periods) {
      const m = by.get(period.key) ?? {
        label: period.label,
        inflow: { baseline: "0", actual: null, forecast: "0" },
        outflow: { baseline: "0", actual: null, forecast: "0" },
      };
      for (const flow of ["inflow", "outflow"] as const) {
        const v = period[flow];
        const s = m[flow];
        s.baseline = decimal.add(s.baseline, v.baseline);
        s.forecast = decimal.add(s.forecast, v.forecast);
        if (v.actual !== null) s.actual = decimal.add(s.actual ?? "0", v.actual);
      }
      by.set(period.key, m);
    }
  }
  const cum = {
    inflow: { b: "0", a: "0", f: "0" },
    outflow: { b: "0", a: "0", f: "0" },
  };
  const keys = [...by.keys()].sort();
  // Every month from the first to the last, so a gap between projects still shows (and carries the cumulative).
  const span: string[] = [];
  for (let mo = keys[0]; mo && mo <= keys.at(-1)!; mo = addMonths(mo, 1)) span.push(mo);
  const months = span.map((month): PortfolioCashMonth => {
    const m = by.get(month) ?? {
      label: monthLabel(month),
      inflow: { baseline: "0", actual: null, forecast: "0" },
      outflow: { baseline: "0", actual: null, forecast: "0" },
    };
    // A month up to the current month has an actual, even where no project had cash in it.
    const past = currentMonth !== null && month <= currentMonth;
    const row = {} as Record<string, string | null>;
    for (const flow of ["inflow", "outflow"] as const) {
      const s = m[flow];
      const c = cum[flow];
      c.b = decimal.add(c.b, s.baseline);
      c.f = decimal.add(c.f, s.forecast);
      const actual = past ? (s.actual ?? "0") : null;
      if (actual !== null) c.a = decimal.add(c.a, actual);
      Object.assign(row, {
        [`${flow}Baseline`]: s.baseline,
        [`${flow}BaselineCum`]: c.b,
        [`${flow}Actual`]: actual,
        [`${flow}ActualCum`]: actual === null ? null : c.a,
        [`${flow}Forecast`]: s.forecast,
        [`${flow}ForecastCum`]: c.f,
      });
    }
    return { month, label: m.label, ...row } as PortfolioCashMonth;
  });
  const toDate = [...months].reverse().find((m) => currentMonth !== null && m.month <= currentMonth) ?? null;
  return { currentMonth, months, toDate };
}
