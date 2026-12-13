/**
 * The working calendar of a schedule document's project, as a company calendar keeps it (settings `calendarDef`,
 * ADR 0014): what a project import sets as the new project's calendar (ADR 0026), and what a schedule imported into an
 * existing project offers to use in place of the project's calendar.
 */
import { type ProjectImportCalendar, type ScheduleProject, WEEKDAYS } from "@pmis/shared";

/** Holidays a company calendar keeps at most (settings `calendarDef`). */
const MAX_HOLIDAYS = 200;
/** Days of one holiday range read at most, so a wrong range in a file cannot flood the calendar. */
const MAX_RANGE_DAYS = 366;

/** Schedule weekdays as the settings write them. */
const WEEKDAY: Record<string, (typeof WEEKDAYS)[number]> = { monday: "mon", tuesday: "tue", wednesday: "wed", thursday: "thu", friday: "fri", saturday: "sat", sunday: "sun" };

/**
 * The project calendar of the file (its default, else the first): the days with working hours and the holidays, one
 * date each, in date order. Null when the file gives no working week.
 */
export function calendarOf(project: ScheduleProject): ProjectImportCalendar | null {
  const cal = project.calendars.find((c) => c.id === project.defaultCalendarId) ?? project.calendars[0];
  if (!cal) return null;
  const workdays = WEEKDAYS.filter((d) => cal.week.some((w) => WEEKDAY[w.day] === d && w.hours.length > 0));
  if (!workdays.length) return null;
  const days = new Map<string, string>();
  for (const e of cal.exceptions) {
    if (e.working) continue;
    let d = new Date(`${e.from}T00:00:00Z`);
    const to = new Date(`${e.to}T00:00:00Z`);
    for (let n = 0; d <= to && n < MAX_RANGE_DAYS; n++, d = new Date(d.getTime() + 86_400_000)) {
      const iso = d.toISOString().slice(0, 10);
      if (!days.has(iso)) days.set(iso, (e.name ?? "").trim().slice(0, 60) || "Holiday");
    }
  }
  const all = [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, name]) => ({ date, name }));
  return { name: cal.name, workdays, holidays: all.slice(0, MAX_HOLIDAYS), hoursPerDay: cal.hoursPerDay, holidaysLeftOut: Math.max(0, all.length - MAX_HOLIDAYS) };
}
