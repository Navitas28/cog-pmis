/**
 * Cash flow vs baseline (domain model 13.1): baseline, actual and forecast per month, grouped into months,
 * quarters or years (calendar or financial year), with cumulative values and net cash.
 *
 * Forecast (simplified, see docs/shortcuts.md): months before the current month are their actuals; what the plan
 * still expects (plan total minus those actuals) is spread over the current and later months in the plan's own
 * proportions, or evenly over the next three months when the plan has no months left. Payment terms and projected
 * schedule dates are not applied yet.
 */

import type { CashGranularity as Granularity } from "@pmis/shared";

/** Amounts per month, keyed "YYYY-MM". */
export type MonthAmounts = Map<string, number>;

export interface CashFlowInput {
  inflow: { baseline: MonthAmounts; actual: MonthAmounts };
  outflow: { baseline: MonthAmounts; actual: MonthAmounts };
  /** Data date "YYYY-MM-DD". Its month is the current month. */
  asOf: string;
  granularity: Granularity;
  /** First month of the reporting year: 4 for an April to March financial year, 1 for calendar years. */
  fyStartMonth: number;
}

export interface FlowValues {
  baseline: number;
  baselineCum: number;
  /** Null for periods that start after the current month. */
  actual: number | null;
  actualCum: number | null;
  forecast: number;
  forecastCum: number;
}

export interface CashFlowPeriod {
  key: string;
  label: string;
  firstMonth: string;
  lastMonth: string;
  inflow: FlowValues;
  outflow: FlowValues;
  net: FlowValues;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const r2 = (n: number) => Math.round(n * 100) / 100;
const sumValues = (m: MonthAmounts, keep: (month: string) => boolean = () => true) => [...m.entries()].reduce((s, [k, v]) => (keep(k) ? s + v : s), 0);

export function addMonths(month: string, n: number): string {
  const [y, mo] = month.split("-").map(Number) as [number, number];
  const i = y * 12 + (mo - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Forecast per month: actuals for closed months, the remaining plan re-spread from the current month on. */
function forecastMonths(baseline: MonthAmounts, actual: MonthAmounts, current: string): MonthAmounts {
  const out: MonthAmounts = new Map();
  for (const [k, v] of actual) if (k < current) out.set(k, v);
  const remaining = sumValues(baseline) - sumValues(actual, (k) => k < current);
  if (remaining <= 0) return out;
  const future = [...baseline.entries()].filter(([k, v]) => k >= current && v > 0);
  const futureTotal = future.reduce((s, [, v]) => s + v, 0);
  if (futureTotal > 0) {
    for (const [k, v] of future) out.set(k, (out.get(k) ?? 0) + (remaining * v) / futureTotal);
  } else {
    for (let i = 0; i < 3; i++) out.set(addMonths(current, i), (out.get(addMonths(current, i)) ?? 0) + remaining / 3);
  }
  return out;
}

/** The reporting period a month falls into. */
function periodOf(month: string, granularity: Granularity, fyStart: number): { key: string; label: string } {
  if (granularity === "month") return { key: month, label: `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}` };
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
  const series = {
    inflow: { ...input.inflow, forecast: forecastMonths(input.inflow.baseline, input.inflow.actual, current) },
    outflow: { ...input.outflow, forecast: forecastMonths(input.outflow.baseline, input.outflow.actual, current) },
  };
  const months = [series.inflow, series.outflow].flatMap((s) => [...s.baseline.keys(), ...s.actual.keys(), ...s.forecast.keys()]).sort();
  if (!months.length) return { periods: [] };

  const periods: CashFlowPeriod[] = [];
  const blank = (): FlowValues => ({ baseline: 0, baselineCum: 0, actual: null, actualCum: null, forecast: 0, forecastCum: 0 });
  for (let mo = months[0]!; mo <= months.at(-1)!; mo = addMonths(mo, 1)) {
    const { key, label } = periodOf(mo, input.granularity, input.fyStartMonth);
    let p = periods.at(-1);
    if (!p || p.key !== key) {
      p = { key, label, firstMonth: mo, lastMonth: mo, inflow: blank(), outflow: blank(), net: blank() };
      periods.push(p);
    }
    p.lastMonth = mo;
    for (const flow of ["inflow", "outflow"] as const) {
      const s = series[flow];
      const v = p[flow];
      v.baseline += s.baseline.get(mo) ?? 0;
      v.forecast += s.forecast.get(mo) ?? 0;
      if (mo <= current) v.actual = (v.actual ?? 0) + (s.actual.get(mo) ?? 0);
    }
  }

  const cum = { inflow: { b: 0, a: 0, f: 0 }, outflow: { b: 0, a: 0, f: 0 } };
  for (const p of periods) {
    for (const flow of ["inflow", "outflow"] as const) {
      const v = p[flow];
      const c = cum[flow];
      c.b += v.baseline;
      c.f += v.forecast;
      v.baselineCum = c.b;
      v.forecastCum = c.f;
      if (v.actual !== null) {
        c.a += v.actual;
        v.actualCum = c.a;
      }
    }
    const minus = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
    p.net = {
      baseline: p.inflow.baseline - p.outflow.baseline,
      baselineCum: p.inflow.baselineCum - p.outflow.baselineCum,
      actual: minus(p.inflow.actual, p.outflow.actual),
      actualCum: minus(p.inflow.actualCum, p.outflow.actualCum),
      forecast: p.inflow.forecast - p.outflow.forecast,
      forecastCum: p.inflow.forecastCum - p.outflow.forecastCum,
    };
    for (const v of [p.inflow, p.outflow, p.net]) {
      for (const k of Object.keys(v) as (keyof FlowValues)[]) if (v[k] !== null) v[k] = r2(v[k]!);
    }
  }
  return { periods };
}
