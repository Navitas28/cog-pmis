/**
 * Cash flow vs baseline (domain model 13.1): baseline, actual and forecast per month, grouped into months,
 * quarters or years (calendar or financial year), with cumulative values and net cash. Exact decimal strings.
 *
 * The forecast is cash (ADR 0015): months before the current month are what was received and paid; the current
 * month is what came in or went out so far plus the forecast lines expected in it; later months are their forecast
 * lines (cash-forecast.ts). The actual row follows the chosen actual basis; the forecast stays on cash.
 */

import { type CashGranularity as Granularity, decimal, FORECAST_BASES, type ForecastBasis } from "@pmis/shared";

/** Amounts per month, keyed "YYYY-MM", as decimal strings. */
export type MonthAmounts = Map<string, string>;

/** A forecast line reduced to what the periods need. */
export interface ForecastAmount {
  direction: "in" | "out";
  month: string;
  basis: ForecastBasis;
  amount: string;
}

export interface CashFlowInput {
  /** baseline: planned per month; actual: on the chosen actual basis; cash: received (inflow) or paid (outflow). */
  inflow: { baseline: MonthAmounts; actual: MonthAmounts; cash: MonthAmounts };
  outflow: { baseline: MonthAmounts; actual: MonthAmounts; cash: MonthAmounts };
  lines: ForecastAmount[];
  /** Data date "YYYY-MM-DD". Its month is the current month. */
  asOf: string;
  granularity: Granularity;
  /** First month of the reporting year: 4 for an April to March financial year, 1 for calendar years. */
  fyStartMonth: number;
}

export interface FlowValues {
  baseline: string;
  baselineCum: string;
  /** Null for periods that start after the current month. */
  actual: string | null;
  actualCum: string | null;
  forecast: string;
  forecastCum: string;
}

/** The inflow forecast of a period by what it rests on: cash already received, or a forecast basis. */
export type ForecastByBasis = Record<"actual" | ForecastBasis, string>;

export interface CashFlowPeriod {
  key: string;
  label: string;
  firstMonth: string;
  lastMonth: string;
  inflow: FlowValues;
  outflow: FlowValues;
  net: FlowValues;
  inflowForecastByBasis: ForecastByBasis;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const add = (m: MonthAmounts, k: string, v: string) => m.set(k, decimal.add(m.get(k) ?? "0", v));

export function addMonths(month: string, n: number): string {
  const [y, mo] = month.split("-").map(Number) as [number, number];
  const i = y * 12 + (mo - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** A month's label in the report, "Apr 2026". */
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** The reporting period a month falls into. */
function periodOf(month: string, granularity: Granularity, fyStart: number): { key: string; label: string } {
  if (granularity === "month") return { key: month, label: monthLabel(month) };
  const [y, mo] = month.split("-").map(Number) as [number, number];
  const fyYear = mo >= fyStart ? y : y - 1;
  const index = (mo - fyStart + 12) % 12;
  const calendar = fyStart === 1;
  const yearLabel = calendar ? String(fyYear) : `FY ${fyYear}-${String((fyYear + 1) % 100).padStart(2, "0")}`;
  if (granularity === "year") return { key: String(fyYear), label: yearLabel };
  const q = Math.floor(index / 3) + 1;
  return { key: `${fyYear}-Q${q}`, label: `Q${q} ${yearLabel}` };
}

export function cashFlow(input: CashFlowInput): { periods: CashFlowPeriod[] } {
  const current = input.asOf.slice(0, 7);
  const forecastOf = (flow: CashFlowInput["inflow"], direction: "in" | "out"): MonthAmounts => {
    const out: MonthAmounts = new Map();
    for (const [k, v] of flow.cash) if (k <= current) add(out, k, v);
    for (const l of input.lines) if (l.direction === direction) add(out, l.month < current ? current : l.month, l.amount);
    return out;
  };
  const series = {
    inflow: { ...input.inflow, forecast: forecastOf(input.inflow, "in") },
    outflow: { ...input.outflow, forecast: forecastOf(input.outflow, "out") },
  };
  const months = [series.inflow, series.outflow].flatMap((s) => [...s.baseline.keys(), ...[...s.actual.keys()].filter((k) => k <= current), ...s.forecast.keys()]).sort();
  if (!months.length) return { periods: [] };

  const periods: CashFlowPeriod[] = [];
  const blank = (): FlowValues => ({ baseline: "0", baselineCum: "0", actual: null, actualCum: null, forecast: "0", forecastCum: "0" });
  const noBasis = (): ForecastByBasis => ({ actual: "0", ...(Object.fromEntries(FORECAST_BASES.map((b) => [b, "0"])) as Record<ForecastBasis, string>) });
  for (let mo = months[0]!; mo <= months.at(-1)!; mo = addMonths(mo, 1)) {
    const { key, label } = periodOf(mo, input.granularity, input.fyStartMonth);
    let p = periods.at(-1);
    if (!p || p.key !== key) {
      p = { key, label, firstMonth: mo, lastMonth: mo, inflow: blank(), outflow: blank(), net: blank(), inflowForecastByBasis: noBasis() };
      periods.push(p);
    }
    p.lastMonth = mo;
    for (const flow of ["inflow", "outflow"] as const) {
      const s = series[flow];
      const v = p[flow];
      v.baseline = decimal.add(v.baseline, s.baseline.get(mo) ?? "0");
      v.forecast = decimal.add(v.forecast, s.forecast.get(mo) ?? "0");
      if (mo <= current) v.actual = decimal.add(v.actual ?? "0", s.actual.get(mo) ?? "0");
    }
    if (mo <= current) p.inflowForecastByBasis.actual = decimal.add(p.inflowForecastByBasis.actual, input.inflow.cash.get(mo) ?? "0");
  }
  for (const l of input.lines) {
    if (l.direction !== "in") continue;
    const month = l.month < current ? current : l.month;
    const p = periods.find((x) => x.firstMonth <= month && month <= x.lastMonth);
    if (p) p.inflowForecastByBasis[l.basis] = decimal.add(p.inflowForecastByBasis[l.basis], l.amount);
  }

  const cum = { inflow: { b: "0", a: "0", f: "0" }, outflow: { b: "0", a: "0", f: "0" } };
  for (const p of periods) {
    for (const flow of ["inflow", "outflow"] as const) {
      const v = p[flow];
      const c = cum[flow];
      c.b = decimal.add(c.b, v.baseline);
      c.f = decimal.add(c.f, v.forecast);
      v.baselineCum = c.b;
      v.forecastCum = c.f;
      if (v.actual !== null) {
        c.a = decimal.add(c.a, v.actual);
        v.actualCum = c.a;
      }
    }
    const minus = (a: string | null, b: string | null) => (a === null || b === null ? null : decimal.sub(a, b));
    p.net = {
      baseline: decimal.sub(p.inflow.baseline, p.outflow.baseline),
      baselineCum: decimal.sub(p.inflow.baselineCum, p.outflow.baselineCum),
      actual: minus(p.inflow.actual, p.outflow.actual),
      actualCum: minus(p.inflow.actualCum, p.outflow.actualCum),
      forecast: decimal.sub(p.inflow.forecast, p.outflow.forecast),
      forecastCum: decimal.sub(p.inflow.forecastCum, p.outflow.forecastCum),
    };
  }
  return { periods };
}
