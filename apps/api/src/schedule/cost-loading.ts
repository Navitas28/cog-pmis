import { type CostCurve, costCurveShare } from "@pmis/shared";

/**
 * Cost loading (domain model 11): an activity's value is spread over its planned calendar days along a curve
 * (linear unless set otherwise).
 * Dates are ISO "YYYY-MM-DD" strings and are treated as whole UTC days, start and finish inclusive.
 */

const DAY = 86_400_000;
const toDay = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const monthOf = (dayNumber: number) => new Date(dayNumber * DAY).toISOString().slice(0, 7);

export interface LoadedActivity {
  start: string;
  finish: string;
  value: number;
  curve?: CostCurve;
}

/** Planned value per month ("YYYY-MM"), summed over all activities. Months without value are absent. */
export function plannedValueByMonth(activities: LoadedActivity[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of activities) {
    if (!(a.value > 0)) continue;
    const curve = a.curve ?? "linear";
    const first = toDay(a.start);
    const last = Math.max(first, toDay(a.finish));
    const days = last - first + 1;
    // Walk month by month instead of day by day: the month gets the curve's share at its last day minus the share
    // before its first day.
    let d = first;
    while (d <= last) {
      const date = new Date(d * DAY);
      const nextMonth = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / DAY);
      const end = Math.min(last, nextMonth - 1);
      const key = monthOf(d);
      // Linear stays value per day x days, so it gives exactly the figures it always gave.
      const planned =
        curve === "linear" ? (a.value / days) * (end - d + 1) : a.value * (costCurveShare(curve, (end - first + 1) / days) - costCurveShare(curve, (d - first) / days));
      out.set(key, (out.get(key) ?? 0) + planned);
      d = end + 1;
    }
  }
  return out;
}

/** Share of an activity planned to be done by the end of a date, 0 to 1, along its cost loading curve. */
export function plannedFractionAt(start: string, finish: string, on: string, curve: CostCurve = "linear"): number {
  const first = toDay(start);
  const last = Math.max(first, toDay(finish));
  const d = toDay(on);
  if (d < first) return 0;
  if (d >= last) return 1;
  const t = (d - first + 1) / (last - first + 1);
  return curve === "linear" ? t : costCurveShare(curve, t);
}

/**
 * Share of an activity planned by the end of a date when its value is loaded along several curves (allocations of
 * different item categories): the value-weighted mean of each curve's share. Without value, along the fallback curve.
 */
export function mixedFractionAt(parts: { curve: CostCurve; value: number }[], start: string, finish: string, on: string, fallback: CostCurve = "linear"): number {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!(total > 0)) return plannedFractionAt(start, finish, on, fallback);
  return parts.reduce((s, p) => s + p.value * plannedFractionAt(start, finish, on, p.curve), 0) / total;
}
