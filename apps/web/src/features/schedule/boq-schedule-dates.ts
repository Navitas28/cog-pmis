import { type ActivityDatesInput, type BoqScheduleInput, type BoqScheduleRow, type DateSpan, spanProblem } from "@pmis/shared";

/** A row whose dates can be edited: a BOQ item to build from, or an activity of the schedule. */
export type DateRow = Pick<BoqScheduleRow, "code" | "name" | "parent" | "depth" | "isSummary">;

/** For rows that each have dates of their own and no overall ones. */
export const NO_PERIOD: DateSpan = { start: "", finish: "" };

/** Dates given to items, by code, where they differ from the overall ones. */
export type ItemDates = ReadonlyMap<string, DateSpan>;

/** The items under a group, or the item itself. Rows are in outline order, so a group's rows follow it. */
function itemsAt(rows: readonly DateRow[], index: number): DateRow[] {
  const row = rows[index]!;
  if (!row.isSummary) return [row];
  const out: DateRow[] = [];
  for (let i = index + 1; i < rows.length && rows[i]!.depth > row.depth; i++) if (!rows[i]!.isSummary) out.push(rows[i]!);
  return out;
}

/** Changes one date of an item, or of every item under a group. Items back on the overall dates follow those again. */
export function withDate(rows: readonly DateRow[], period: DateSpan, dates: ItemDates, index: number, field: keyof DateSpan, value: string): ItemDates {
  const next = new Map(dates);
  for (const item of itemsAt(rows, index)) {
    const span = { ...(next.get(item.code) ?? period), [field]: value };
    if (span.start === period.start && span.finish === period.finish) next.delete(item.code);
    else next.set(item.code, span);
  }
  return next;
}

/** Every row's dates: an item's own or the overall ones; a group spans the items under it, blank while one is blank. */
export function rowDates(rows: readonly DateRow[], period: DateSpan, dates: ItemDates): DateSpan[] {
  const out = rows.map((r) => (r.isSummary ? null : (dates.get(r.code) ?? period)));
  // From the bottom up, each row widens the group above it.
  const at = new Map(rows.map((r, i) => [r.code, i]));
  for (let i = rows.length - 1; i >= 0; i--) {
    const own = out[i];
    const parent = rows[i]!.parent;
    if (!own || parent === null) continue;
    const p = at.get(parent)!;
    const sum = out[p];
    out[p] = sum ? { start: own.start < sum.start ? own.start : sum.start, finish: !own.finish || !sum.finish ? "" : own.finish > sum.finish ? own.finish : sum.finish } : own;
  }
  return out.map((s) => s ?? { start: "", finish: "" });
}

/** What is wrong with items' dates, by code. */
export function dateProblems(rows: readonly DateRow[], period: DateSpan | undefined, dates: ItemDates): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    const problem = r.isSummary ? null : spanProblem(dates.get(r.code) ?? period ?? NO_PERIOD, period);
    if (problem) out.set(r.code, problem);
  }
  return out;
}

/** Keys grouped by the dates they share, in the order the dates first appear. */
function bySpan(entries: Iterable<readonly [string, DateSpan]>): (DateSpan & { keys: string[] })[] {
  const groups = new Map<string, DateSpan & { keys: string[] }>();
  for (const [key, span] of entries) {
    const at = `${span.start} ${span.finish}`;
    const g = groups.get(at);
    if (g) g.keys.push(key);
    else groups.set(at, { ...span, keys: [key] });
  }
  return [...groups.values()];
}

/** The changed items as the API takes them: codes grouped by the dates they share. */
export function groupedDates(rows: readonly DateRow[], dates: ItemDates): NonNullable<BoqScheduleInput["dates"]> {
  const changed = rows.flatMap((r) => {
    const span = r.isSummary ? undefined : dates.get(r.code);
    return span ? [[r.code, span] as const] : [];
  });
  return bySpan(changed).map(({ keys, ...span }) => ({ ...span, codes: keys }));
}

/** The dates of a saved schedule's activities, by code; one without dates is left out. */
export function savedDates(activities: readonly { wbs: string; isSummary: boolean; plannedStart: string | null; plannedFinish: string | null }[]): ItemDates {
  return new Map(activities.filter((a) => !a.isSummary && (a.plannedStart || a.plannedFinish)).map((a) => [a.wbs, { start: a.plannedStart ?? "", finish: a.plannedFinish ?? "" }]));
}

/** The activities whose dates differ from the saved ones, with their new dates. */
export function changedDates<A extends { wbs: string }>(activities: readonly A[], saved: ItemDates, dates: ItemDates): { activity: A; span: DateSpan }[] {
  return activities.flatMap((activity) => {
    const was = saved.get(activity.wbs) ?? NO_PERIOD;
    const span = dates.get(activity.wbs) ?? NO_PERIOD;
    return was.start === span.start && was.finish === span.finish ? [] : [{ activity, span }];
  });
}

/** Changed activities as the API takes them: ids grouped by the dates they share. */
export function groupedActivities(changes: readonly { activity: { id: string }; span: DateSpan }[]): ActivityDatesInput["dates"] {
  return bySpan(changes.map((c) => [c.activity.id, c.span] as const)).map(({ keys, ...span }) => ({ ...span, activityIds: keys }));
}
