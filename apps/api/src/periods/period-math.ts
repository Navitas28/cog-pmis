/**
 * Period review arithmetic (domain model 12.6). Pure functions over ISO dates ("YYYY-MM-DD", whole UTC days)
 * and quantities, shared by the API and the demo seed.
 */
import type { PeriodKind } from "@pmis/shared";
import { plannedFractionAt } from "../schedule/cost-loading";

export interface PeriodRange {
  start: string;
  end: string;
}

const DAY = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => toIso(toMs(iso) + n * DAY);

/** The period a date falls in: the calendar month, or the Monday-to-Sunday week. */
export function periodContaining(kind: PeriodKind, date: string): PeriodRange {
  const d = new Date(toMs(date));
  if (kind === "week") {
    const sinceMonday = (d.getUTCDay() + 6) % 7;
    const start = addDays(date, -sinceMonday);
    return { start, end: addDays(start, 6) };
  }
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  return { start: toIso(Date.UTC(y, m, 1)), end: toIso(Date.UTC(y, m + 1, 0)) };
}

/** The period right after another one. */
export function nextPeriod(kind: PeriodKind, previous: PeriodRange): PeriodRange {
  return periodContaining(kind, addDays(previous.end, 1));
}

/** Planned quantity of one allocation from one baseline activity, with that activity's baseline dates. */
export interface PlanSlice {
  start: string;
  finish: string;
  quantity: number;
}

/** Quantity the baseline plans done by the end of a date. */
export function plannedBy(slices: PlanSlice[], date: string): number {
  return slices.reduce((sum, s) => sum + s.quantity * plannedFractionAt(s.start, s.finish, date), 0);
}

/** Quantity the baseline plans inside the period: planned by its end minus planned before its start. */
export function plannedInPeriod(slices: PlanSlice[], period: PeriodRange): number {
  return plannedBy(slices, period.end) - plannedBy(slices, addDays(period.start, -1));
}

/** The target proposed at period start: the plan, capped at the work still left to do. */
export function proposedTarget(a: { planned: number; allocated: number; doneBefore: number }): number {
  return Math.max(0, Math.min(a.planned, a.allocated - a.doneBefore));
}

/** Behind: achieved fell short of a positive target by more than thresholdPct of that target. */
export function isBehind(a: { target: number | null; achieved: number }, thresholdPct: number): boolean {
  if (a.target === null || !(a.target > 0)) return false;
  return a.target - a.achieved > (a.target * thresholdPct) / 100 + 1e-9;
}
