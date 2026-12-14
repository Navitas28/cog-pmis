/** Helpers shared by the space fixtures. Fixture data only: nothing here is used by the feature itself. */

/** A fixed, valid version 4 uuid for fixture record `n`, so ids are stable across runs and screenshots. */
export const fid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The day the fixtures treat as today. */
export const FIXTURE_TODAY = "2026-12-14";

/** The last day of each month from `first` (YYYY-MM) for `count` months, with `today` placed in date order. */
export function monthEnds(first: string, count: number, today: string): string[] {
  const [y, m] = first.split("-").map(Number) as [number, number];
  const ends = Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1 + i + 1, 0)).toISOString().slice(0, 10));
  return [...new Set([...ends, today])].sort();
}

/** Months (fractional) from the start of `first` (YYYY-MM) to the end of `date`. */
export function monthsSince(first: string, date: string): number {
  const [y, m] = first.split("-").map(Number) as [number, number];
  const d = new Date(`${date}T00:00:00Z`);
  const whole = (d.getUTCFullYear() - y) * 12 + d.getUTCMonth() - (m - 1);
  const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return whole + d.getUTCDate() / days;
}

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** A percentage 0-100 with one decimal. */
export const pct = (share: number) => Math.round(clamp01(share) * 1000) / 10;
