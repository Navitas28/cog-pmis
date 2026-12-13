/**
 * Period review arithmetic (domain model 12.6). Pure functions over ISO dates ("YYYY-MM-DD", whole UTC days)
 * and quantities, shared by the API and the demo seed.
 */
import type { CostCurve, MonthCloseDay, PeriodRule, Weekday } from "@pmis/shared";
import { plannedFractionAt } from "../schedule/cost-loading";

export interface PeriodRange {
  start: string;
  end: string;
}

const DAY = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => toIso(toMs(iso) + n * DAY);

const WEEKDAY_INDEX: Record<Weekday, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** The day a monthly period closes in a given month (month is 0-based). */
function monthCloseDate(closeDay: MonthCloseDay, year: number, month: number): string {
  const last = new Date(Date.UTC(year, month + 1, 0));
  if (closeDay === "last") return toIso(last.getTime());
  if (typeof closeDay === "number") return toIso(Date.UTC(year, month, closeDay));
  const back = (last.getUTCDay() - WEEKDAY_INDEX[closeDay.slice(5) as Weekday] + 7) % 7;
  return toIso(last.getTime() - back * DAY);
}

/** The first close day on or after a date. */
function closeOnOrAfter(rule: PeriodRule, date: string): string {
  const d = new Date(toMs(date));
  if (rule.kind === "week") return addDays(date, (WEEKDAY_INDEX[rule.closeDay] - d.getUTCDay() + 7) % 7);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const thisMonth = monthCloseDate(rule.closeDay, y, m);
  return thisMonth >= date ? thisMonth : monthCloseDate(rule.closeDay, y, m + 1);
}

/** The close day before the period ending on a given close day. */
function previousClose(rule: PeriodRule, end: string): string {
  if (rule.kind === "week") return addDays(end, -7);
  const d = new Date(toMs(end));
  return monthCloseDate(rule.closeDay, d.getUTCFullYear(), d.getUTCMonth() - 1);
}

/** The period a date falls in under a rule: from the day after one close day to the next close day. */
export function periodContaining(rule: PeriodRule, date: string): PeriodRange {
  const end = closeOnOrAfter(rule, date);
  return { start: addDays(previousClose(rule, end), 1), end };
}

/**
 * The period right after another one: it starts the day after the previous end and ends on the first close day
 * under the current rule. A changed rule so applies from the next period, and periods already opened keep their dates.
 */
export function nextPeriod(rule: PeriodRule, previous: PeriodRange): PeriodRange {
  const start = addDays(previous.end, 1);
  return { start, end: closeOnOrAfter(rule, start) };
}

/** Planned quantity of one allocation from one baseline activity, with that activity's baseline dates. */
export interface PlanSlice {
  start: string;
  finish: string;
  quantity: number;
  /** Cost loading curve frozen with the baseline; linear when absent. */
  curve?: CostCurve;
}

/** Quantity the baseline plans done by the end of a date. */
export function plannedBy(slices: PlanSlice[], date: string): number {
  return slices.reduce((sum, s) => sum + s.quantity * plannedFractionAt(s.start, s.finish, date, s.curve), 0);
}

/** Quantity the baseline plans inside the period: planned by its end minus planned before its start. */
export function plannedInPeriod(slices: PlanSlice[], period: PeriodRange): number {
  return plannedBy(slices, period.end) - plannedBy(slices, addDays(period.start, -1));
}

const EPS = 1e-6;

/** What the period review needs of one allocation's figures to judge it. */
export interface ReviewInput {
  allocated: number;
  /** Planned inside the period. */
  plan: number;
  /** Planned by period end. */
  planCumulative: number;
  /** Done before the period started. */
  doneBefore: number;
  /** The target set for the period; null when none was stored. */
  target: number | null;
  achieved: number;
}

/**
 * Carried-over work: what the baseline planned before the period started that was not done by then, never more than
 * the work left. Planned before the start is the plan by period end less the plan in the period, so a closed period
 * gets it from its frozen figures.
 */
export function carriedOver(a: Pick<ReviewInput, "allocated" | "plan" | "planCumulative" | "doneBefore">): number {
  const left = Math.max(0, a.allocated - a.doneBefore);
  const owed = a.planCumulative - a.plan - a.doneBefore;
  return owed > EPS ? Math.min(owed, left) : 0;
}

/**
 * The target proposed at period start: the plan for the period plus the work carried over into it, capped at the work
 * still left to do.
 */
export function proposedTarget(a: { planned: number; carriedOver?: number; allocated: number; doneBefore: number }): number {
  return Math.max(0, Math.min(a.planned + (a.carriedOver ?? 0), a.allocated - a.doneBefore));
}

/**
 * The target an allocation is reviewed against: the one stored for the period, else the one that would be proposed
 * (plan plus carried-over work, capped at the work left). A period opened before carried-over work was proposed so
 * still reviews it, and work done with nothing planned is reviewed against zero.
 */
export function effectiveTarget(a: Pick<ReviewInput, "allocated" | "plan" | "planCumulative" | "doneBefore" | "target">): number {
  return a.target ?? proposedTarget({ planned: a.plan, carriedOver: carriedOver(a), allocated: a.allocated, doneBefore: a.doneBefore });
}

/** Behind: achieved fell short of a positive target by more than thresholdPct of that target. */
export function isBehind(a: { target: number | null; achieved: number }, thresholdPct: number): boolean {
  if (a.target === null || !(a.target > 0)) return false;
  return a.target - a.achieved > (a.target * thresholdPct) / 100 + 1e-9;
}

/**
 * Where an allocation stands in a period, against its effective target:
 * - behind: short of a positive target by more than the threshold;
 * - on_target: within the threshold of a positive target, up to meeting it;
 * - ahead: more than a positive target done;
 * - unplanned: work done against a target of zero (nothing planned, carried over or targeted);
 * - none: nothing targeted and nothing done.
 */
export type ReviewStatus = "behind" | "on_target" | "ahead" | "unplanned" | "none";

export function reviewStatus(a: ReviewInput, thresholdPct: number): ReviewStatus {
  const target = effectiveTarget(a);
  if (isBehind({ target, achieved: a.achieved }, thresholdPct)) return "behind";
  if (target > EPS) return a.achieved > target + EPS ? "ahead" : "on_target";
  return a.achieved > EPS ? "unplanned" : "none";
}
