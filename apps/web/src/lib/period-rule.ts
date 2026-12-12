import type { MonthCloseDay, PeriodRule, Weekday } from "@pmis/shared";

const WEEKDAY_NAMES: Record<Weekday, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

export const weekdayName = (d: Weekday) => WEEKDAY_NAMES[d];

const ordinal = (n: number) => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
};

/** "the 25th", "the last day", "the last Friday". */
export function monthCloseDayName(d: MonthCloseDay): string {
  if (typeof d === "number") return `the ${ordinal(d)}`;
  if (d === "last") return "the last day";
  return `the last ${WEEKDAY_NAMES[d.slice(5) as Weekday]}`;
}

/** "Monthly, closing on the 25th" or "Weekly, closing on Sunday". */
export function describePeriodRule(rule: PeriodRule): string {
  return rule.kind === "week" ? `Weekly, closing on ${WEEKDAY_NAMES[rule.closeDay]}` : `Monthly, closing on ${monthCloseDayName(rule.closeDay)}`;
}
