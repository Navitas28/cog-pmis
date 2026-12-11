/**
 * Cost loading (domain model 11): an activity's value is spread linearly over its planned calendar days.
 * Dates are ISO "YYYY-MM-DD" strings and are treated as whole UTC days, start and finish inclusive.
 */

const DAY = 86_400_000;
const toDay = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const monthOf = (dayNumber: number) => new Date(dayNumber * DAY).toISOString().slice(0, 7);

export interface LoadedActivity {
  start: string;
  finish: string;
  value: number;
}

/** Planned value per month ("YYYY-MM"), summed over all activities. Months without value are absent. */
export function plannedValueByMonth(activities: LoadedActivity[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of activities) {
    if (!(a.value > 0)) continue;
    const first = toDay(a.start);
    const last = Math.max(first, toDay(a.finish));
    const perDay = a.value / (last - first + 1);
    // Walk month by month instead of day by day: add the days that fall into each month.
    let d = first;
    while (d <= last) {
      const date = new Date(d * DAY);
      const nextMonth = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / DAY);
      const end = Math.min(last, nextMonth - 1);
      const key = monthOf(d);
      out.set(key, (out.get(key) ?? 0) + perDay * (end - d + 1));
      d = end + 1;
    }
  }
  return out;
}

/** Share of an activity planned to be done by the end of a date, 0 to 1. */
export function plannedFractionAt(start: string, finish: string, on: string): number {
  const first = toDay(start);
  const last = Math.max(first, toDay(finish));
  const d = toDay(on);
  if (d < first) return 0;
  if (d >= last) return 1;
  return (d - first + 1) / (last - first + 1);
}
