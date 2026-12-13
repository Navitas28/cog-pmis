/** The site timezone of a project created without one (the projects table default). */
export const DEFAULT_TIMEZONE = "Asia/Kolkata";

/**
 * Today as an ISO date "YYYY-MM-DD" in an IANA timezone (the site day, domain model). Every "today" of a project is
 * the day at its site, so pass the project's timezone: the UTC date is a day behind in India from midnight to 05:30.
 * `at` reads the day of another instant.
 */
export const todayIn = (timeZone: string, at: Date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/** How far a timezone's wall clock is ahead of UTC at an instant, in milliseconds. */
function offsetAt(timeZone: string, ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - Math.floor(ms / 1000) * 1000;
}

/** The instant the site day of `at` began in a timezone: midnight there. */
export function startOfDayIn(timeZone: string, at: Date = new Date()): Date {
  const midnight = Date.parse(`${todayIn(timeZone, at)}T00:00:00Z`);
  // Once from the UTC midnight, once more from the first guess, so a change of offset that day is followed.
  const guess = midnight - offsetAt(timeZone, midnight);
  return new Date(midnight - offsetAt(timeZone, guess));
}

/** An ISO date as people read it: "2026-12-15" as "15 Dec 2026". */
export const formatDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
