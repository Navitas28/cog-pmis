import { describe, expect, it } from "vitest";
import { WorkCalendar } from "./calendar";

const sixDay = { workdays: ["mon", "tue", "wed", "thu", "fri", "sat"] as const, holidays: [{ date: "2026-01-26", name: "Republic Day", everyYear: true }] };

describe("working calendar", () => {
  it("skips Sundays and yearly holidays in every year", () => {
    const cal = new WorkCalendar({ ...sixDay, workdays: [...sixDay.workdays] }, "2027-01-01");
    // 2027-01-24 is a Sunday, 2027-01-26 is Republic Day.
    expect(cal.isWorkday("2027-01-23")).toBe(true);
    expect(cal.isWorkday("2027-01-24")).toBe(false);
    expect(cal.isWorkday("2027-01-26")).toBe(false);
    expect(cal.workdaysBetween("2027-01-23", "2027-01-30")).toBe(6);
  });

  it("skips one-off holidays only in their year", () => {
    const cal = new WorkCalendar({ workdays: ["mon", "tue", "wed", "thu", "fri"], holidays: [{ date: "2026-11-09", everyYear: false }] }, "2026-01-01");
    expect(cal.isWorkday("2026-11-09")).toBe(false);
    expect(cal.isWorkday("2027-11-09")).toBe(true);
  });

  it("maps dates to working day numbers and back, moving off non-working days", () => {
    const cal = new WorkCalendar({ ...sixDay, workdays: [...sixDay.workdays] }, "2027-01-20");
    const sat = cal.indexOf("2027-01-23", "on_or_after");
    expect(cal.indexOf("2027-01-24", "on_or_after")).toBe(sat + 1); // Sunday -> Monday
    expect(cal.indexOf("2027-01-24", "on_or_before")).toBe(sat); // Sunday -> Saturday
    expect(cal.dateOf(sat + 1)).toBe("2027-01-25");
    expect(cal.dateOf(sat + 2)).toBe("2027-01-27"); // over the holiday
    expect(cal.dateOf(sat + 300)).toBe(cal.dateOf(cal.indexOf(cal.dateOf(sat + 300), "on_or_after")));
  });

  it("refuses a calendar without working days", () => {
    expect(() => new WorkCalendar({ workdays: [], holidays: [] }, "2027-01-01")).toThrow(/working day/);
  });
});
