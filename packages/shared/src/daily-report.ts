/**
 * Daily report and daily notes (domain model 12.5, ADR 0033). The report for a date is derived from the progress entries
 * of that day and the project's plan, plus the optional notes the site team writes: today's work, blockers, tomorrow's
 * plan and photos. Nothing here stores a second progress figure. Shared by the API and the web app.
 */
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const noteText = z.string().trim().max(3000, "At most 3000 characters").nullish();

/** One person's note for one day. Every text is optional; photos are added to the note afterwards. */
export const dailyNoteInput = z.object({
  date: isoDate,
  todayWork: noteText,
  blockers: noteText,
  tomorrowPlan: noteText,
});
export type DailyNoteInput = z.infer<typeof dailyNoteInput>;

export interface DailyNotePhoto {
  id: string;
  fileName: string;
  takenAt: string | null;
}

export interface DailyNote {
  id: string;
  date: string;
  author: { id: string; name: string } | null;
  todayWork: string | null;
  blockers: string | null;
  tomorrowPlan: string | null;
  photos: DailyNotePhoto[];
  /** The author, or someone who manages the project, may change or remove it. */
  canEdit: boolean;
  updatedAt: string;
}

/** Work reported on one allocation that day. Quantities, never amounts. */
export interface DailyReportItem {
  itemCode: string;
  itemName: string;
  unit: string | null;
  layer: string | null;
  /** Reported that day (negative for a correction). */
  today: number;
  /** Reported up to and including that day, and the allocated quantity. */
  done: number;
  allocated: number;
  percent: number | null;
}

export interface DailyReportLocation {
  locationId: string;
  name: string;
  parent: string | null;
  items: DailyReportItem[];
}

/** An activity with linked work reported that day: how far it moved and where it stands. */
export interface DailyReportActivity {
  id: string;
  code: string;
  name: string;
  /** Points of the activity's linked work done that day. */
  todayPoints: number | null;
  donePercent: number | null;
  plannedPercent: number | null;
}

export interface DailyReportPhoto {
  id: string;
  source: "progress" | "note";
  /** What it shows: the item and place of the progress update, or the author of the note. */
  caption: string | null;
}

export interface DailyReportObservation {
  id: string;
  locationName: string;
  itemCode: string | null;
  estimatedPercent: number;
  confidence: number;
  status: string;
}

export interface DailyReportHindrance {
  title: string;
  itemCode: string;
  locationName: string;
  dueDate: string | null;
  overdue: boolean;
}

export interface DailyReport {
  date: string;
  project: { code: string; name: string };
  /** The day is today at the site. Open hindrances are of now, so they are only given for today. */
  isToday: boolean;
  hasPlan: boolean;
  /** As of the end of that day, weighted by value (the Progress page's figures). */
  achievedPercent: number | null;
  plannedPercent: number | null;
  gapPoints: number | null;
  /** Points of the project done that day, by value. */
  todayPoints: number | null;
  entryCount: number;
  locations: DailyReportLocation[];
  activities: DailyReportActivity[];
  /** Share of allocated value that no schedule activity plans or tracks: why Schedule and Progress can differ. */
  unlinkedPercent: number | null;
  photos: DailyReportPhoto[];
  notes: DailyNote[];
  observations: DailyReportObservation[];
  hindrances: DailyReportHindrance[];
}

/** One day of the daily progress chart. */
export interface DailyProgressDay {
  date: string;
  /** Points of the project done that day, by value. */
  points: number;
  /** Cumulative points up to the end of that day. */
  cumulative: number;
}

export interface DailyProgressSeries {
  from: string;
  to: string;
  days: DailyProgressDay[];
}
