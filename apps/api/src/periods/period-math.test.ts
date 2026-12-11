import { describe, expect, it } from "vitest";
import { isBehind, nextPeriod, periodContaining, plannedInPeriod, proposedTarget } from "./period-math";

describe("period boundaries", () => {
  it("a month period is the calendar month around the date", () => {
    expect(periodContaining("month", "2026-02-14")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(periodContaining("month", "2028-02-29")).toEqual({ start: "2028-02-01", end: "2028-02-29" });
    expect(periodContaining("month", "2026-12-31")).toEqual({ start: "2026-12-01", end: "2026-12-31" });
  });

  it("a week period runs Monday to Sunday", () => {
    // 2026-12-11 is a Friday.
    expect(periodContaining("week", "2026-12-11")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(periodContaining("week", "2026-12-07")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(periodContaining("week", "2026-12-13")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
  });

  it("the next period starts the day after the last one ends", () => {
    expect(nextPeriod("month", { start: "2026-12-01", end: "2026-12-31" })).toEqual({ start: "2027-01-01", end: "2027-01-31" });
    expect(nextPeriod("week", { start: "2026-12-28", end: "2027-01-03" })).toEqual({ start: "2027-01-04", end: "2027-01-10" });
  });
});

describe("plan, target and behind", () => {
  const nov = { start: "2026-11-01", end: "2026-11-30" };

  it("plans the share of each baseline slice that falls inside the period", () => {
    // 10 days, 100 units: 10 per day. Days 26 Nov to 30 Nov are in November: 5 days.
    expect(plannedInPeriod([{ start: "2026-11-26", finish: "2026-12-05", quantity: 100 }], nov)).toBeCloseTo(50, 6);
    // Fully inside, fully before and fully after.
    expect(plannedInPeriod([{ start: "2026-11-03", finish: "2026-11-04", quantity: 8 }], nov)).toBeCloseTo(8, 6);
    expect(plannedInPeriod([{ start: "2026-10-01", finish: "2026-10-31", quantity: 8 }], nov)).toBe(0);
    expect(plannedInPeriod([{ start: "2026-12-01", finish: "2026-12-31", quantity: 8 }], nov)).toBe(0);
    // Slices of one allocation add up.
    expect(
      plannedInPeriod(
        [
          { start: "2026-11-01", finish: "2026-11-30", quantity: 30 },
          { start: "2026-11-21", finish: "2026-11-30", quantity: 10 },
        ],
        nov,
      ),
    ).toBeCloseTo(40, 6);
  });

  it("proposes the plan as target, but never more than the work still left at period start", () => {
    expect(proposedTarget({ planned: 40, allocated: 100, doneBefore: 20 })).toBe(40);
    expect(proposedTarget({ planned: 40, allocated: 100, doneBefore: 90 })).toBe(10);
    expect(proposedTarget({ planned: 40, allocated: 100, doneBefore: 120 })).toBe(0);
  });

  it("flags work behind target by more than the threshold share of the target", () => {
    expect(isBehind({ target: 100, achieved: 91 }, 10)).toBe(false);
    expect(isBehind({ target: 100, achieved: 90 }, 10)).toBe(false);
    expect(isBehind({ target: 100, achieved: 89.9 }, 10)).toBe(true);
    expect(isBehind({ target: 0, achieved: 0 }, 10)).toBe(false);
    expect(isBehind({ target: null, achieved: 0 }, 10)).toBe(false);
  });
});
