/**
 * Working calendar for the schedule calculation (ADR 0014): working weekdays and holidays.
 * Dates are ISO "YYYY-MM-DD" strings, read as whole UTC days.
 * Working days are numbered from the first working day on or after an origin date, so the calculation can add and
 * compare working days as plain integers.
 */

const DAY = 86_400_000;
const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const toDay = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const toIso = (dayNumber: number) => new Date(dayNumber * DAY).toISOString().slice(0, 10);

export interface CalendarRules {
  workdays: readonly string[];
  /** A holiday with everyYear falls on the same month and day in every year; otherwise only on its date. */
  holidays: readonly { date: string; everyYear: boolean }[];
}

export class WorkCalendar {
  private readonly workdays: Set<string>;
  private readonly onceOff: Set<string>;
  private readonly yearly: Set<string>;
  /** Day numbers of working days from the origin on, extended on demand. */
  private readonly days: number[] = [];
  private readonly origin: number;

  constructor(rules: CalendarRules, origin: string) {
    this.workdays = new Set(rules.workdays);
    this.onceOff = new Set(rules.holidays.filter((h) => !h.everyYear).map((h) => h.date));
    this.yearly = new Set(rules.holidays.filter((h) => h.everyYear).map((h) => h.date.slice(5)));
    this.origin = toDay(origin);
    this.extendTo(0);
  }

  isWorkday(iso: string): boolean {
    return this.isWorkdayNumber(toDay(iso));
  }

  /** Number of the working day on a date, or of the nearest working day after (or before) it when it is not one. */
  indexOf(iso: string, dir: "on_or_after" | "on_or_before"): number {
    const d = toDay(iso);
    if (d < this.origin) throw new Error(`Date ${iso} is before the calendar origin ${toIso(this.origin)}`);
    while (this.days.at(-1)! < d) this.extendTo(this.days.length);
    // First working day on or after d.
    let lo = 0;
    let hi = this.days.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.days[mid]! < d) lo = mid + 1;
      else hi = mid;
    }
    if (dir === "on_or_after" || this.days[lo] === d) return lo;
    return lo - 1;
  }

  /** Date of a working day number. */
  dateOf(index: number): string {
    if (index < 0) throw new Error("Working day before the calendar origin");
    this.extendTo(index);
    return toIso(this.days[index]!);
  }

  /** Working days from a to b, both included. Zero or less when b is before a. */
  workdaysBetween(a: string, b: string): number {
    return this.indexOf(b, "on_or_before") - this.indexOf(a, "on_or_after") + 1;
  }

  private isWorkdayNumber(d: number): boolean {
    const iso = toIso(d);
    return this.workdays.has(WEEKDAY_KEYS[new Date(d * DAY).getUTCDay()]!) && !this.onceOff.has(iso) && !this.yearly.has(iso.slice(5));
  }

  private extendTo(index: number) {
    let d = this.days.length ? this.days.at(-1)! + 1 : this.origin;
    while (this.days.length <= index) {
      // Holidays cannot cover every working weekday for a year, so a year without one means no working days.
      const limit = d + 366;
      while (!this.isWorkdayNumber(d)) {
        if (++d > limit) throw new Error("The calendar has no working day");
      }
      this.days.push(d++);
    }
  }
}
