/**
 * Building a project's schedule from its BOQ (ADR 0050) and editing planned dates on the schedule page: what the
 * preview shows and what saving takes, shared by the API and the web.
 */
import { z } from "zod";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date")
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Not a real date");

export interface DateSpan {
  start: string;
  finish: string;
}

/** What is wrong with an item's dates inside the overall period, or null. Dates are yyyy-mm-dd; blank is missing. */
export function spanProblem(span: DateSpan, period?: DateSpan): string | null {
  if (!span.start || !span.finish) return "Enter a start and an end date";
  if (span.finish < span.start) return "The end date is before the start date";
  if (period && (span.start < period.start || span.finish > period.finish)) return "Outside the overall dates";
  return null;
}

/**
 * Saves the schedule: the overall tentative dates, which every item gets, and the items given other dates, grouped by
 * the dates they share. `revision` is the preview's, so a BOQ that changed since is previewed again, not saved unseen.
 */
export const boqScheduleInput = z
  .object({
    revision: z.string().min(1).max(100),
    start: isoDate,
    finish: isoDate,
    dates: z.array(z.object({ start: isoDate, finish: isoDate, codes: z.array(z.string().min(1).max(200)).min(1).max(20_000) })).max(20_000).default([]),
  })
  .superRefine((v, ctx) => {
    const problem = spanProblem(v);
    if (problem) ctx.addIssue({ code: "custom", path: ["finish"], message: problem });
    v.dates.forEach((d, i) => {
      const p = spanProblem(d, v);
      if (p) ctx.addIssue({ code: "custom", path: ["dates", i], message: `${d.codes[0]}: ${p}` });
    });
  });
export type BoqScheduleInput = z.input<typeof boqScheduleInput>;

/** New planned dates of activities already in the schedule, grouped by the dates they share. */
export const activityDatesInput = z
  .object({ dates: z.array(z.object({ start: isoDate, finish: isoDate, activityIds: z.array(z.string().uuid()).min(1).max(20_000) })).min(1).max(20_000) })
  .superRefine((v, ctx) => {
    v.dates.forEach((d, i) => {
      const problem = spanProblem(d);
      if (problem) ctx.addIssue({ code: "custom", path: ["dates", i], message: problem });
    });
    const ids = v.dates.flatMap((d) => d.activityIds);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["dates"], message: "The same row is given dates twice" });
  });
export type ActivityDatesInput = z.input<typeof activityDatesInput>;

/** One activity the schedule would get, in outline order. */
export interface BoqScheduleRow {
  code: string;
  name: string;
  /** Code of the summary it sits under, or null at the top. */
  parent: string | null;
  depth: number;
  /** A BOQ group: a summary spanning the activities under it, without dates of its own. */
  isSummary: boolean;
  /** The item has quantity assigned to a location, so the activity links to work at once. False on summaries. */
  assigned: boolean;
}

export interface BoqSchedulePreview {
  /** Why the schedule cannot be built from the BOQ now, or null when it can. */
  blocked: "has_activities" | "no_items" | null;
  revision: string;
  /** The project's own dates, to start from; null where it has none. */
  start: string | null;
  finish: string | null;
  rows: BoqScheduleRow[];
  /** What must change in the BOQ first; the schedule cannot be saved while there are any. */
  problems: string[];
  warnings: string[];
}

/** Where the schedule's dates come from, for the note on the schedule page. */
export interface ScheduleOrigin {
  /** Built from the BOQ on tentative dates, with no baseline frozen and no schedule imported since. */
  tentative: boolean;
}
