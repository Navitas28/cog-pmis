/**
 * Shares of one activity's linked work in a period (backlog C7, ADR 0017): planned by, done before, done by and
 * measured by the period's last day, weighted by value. Pure, so the open period's live figures and the snapshot
 * written at close come from the same arithmetic.
 */
import { type PeriodRange, plannedBy, type PlanSlice } from "./period-math";

/** One allocation linked to the activity, with its figures as at period end. */
export interface ActivityLink {
  allocated: number;
  rate: number | null;
  /** Share of the allocation that belongs to this activity: link weight over the allocation's link weights. */
  split: number;
  doneBefore: number;
  cumulative: number;
  /** Approved measured quantity by period end; null when not known (snapshots taken before it was frozen). */
  measured: number | null;
}

export interface ActivityShares {
  /** Percent of the activity's baseline value planned by period end. Null without baseline slices. */
  plannedPercent: number | null;
  /** Percentage points done inside the period. */
  achievedPercent: number | null;
  donePercent: number | null;
  measuredPercent: number | null;
}

export const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Value-weighted mean of shares in percent; an even mean by count when the parts carry no value. Null without parts. */
export function weightedPercent(parts: { share: number; value: number }[]): number | null {
  if (!parts.length) return null;
  const total = parts.reduce((s, p) => s + p.value, 0);
  const mean = total > 0 ? parts.reduce((s, p) => s + p.share * p.value, 0) / total : parts.reduce((s, p) => s + p.share, 0) / parts.length;
  return mean * 100;
}

export function activityShares(a: { links: ActivityLink[]; plan: (PlanSlice & { rate: number | null })[] }, range: PeriodRange): ActivityShares {
  const links = a.links.filter((l) => l.allocated > 0 && l.split > 0);
  const value = (l: ActivityLink) => l.allocated * l.split * (l.rate ?? 0);
  const shareOf = (pick: (l: ActivityLink) => number) => weightedPercent(links.map((l) => ({ share: clamp01(pick(l) / l.allocated), value: value(l) })));
  const done = shareOf((l) => l.cumulative);
  const before = shareOf((l) => l.doneBefore);
  const slices = a.plan.filter((s) => s.quantity > 0);
  return {
    plannedPercent: weightedPercent(slices.map((s) => ({ share: clamp01(plannedBy([s], range.end) / s.quantity), value: s.quantity * (s.rate ?? 0) }))),
    achievedPercent: done === null || before === null ? null : done - before,
    donePercent: done,
    measuredPercent: links.some((l) => l.measured !== null) ? shareOf((l) => l.measured ?? 0) : null,
  };
}
