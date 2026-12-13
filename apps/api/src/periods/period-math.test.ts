import { describe, expect, it } from "vitest";
import { carriedOver, effectiveTarget, isBehind, nextPeriod, periodContaining, plannedInPeriod, proposedTarget, reviewStatus } from "./period-math";

describe("period boundaries", () => {
  const month = { kind: "month", closeDay: "last" } as const;
  const week = { kind: "week", closeDay: "sun" } as const;

  it("a month period closing on the last day is the calendar month around the date", () => {
    expect(periodContaining(month, "2026-02-14")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(periodContaining(month, "2028-02-29")).toEqual({ start: "2028-02-01", end: "2028-02-29" });
    expect(periodContaining(month, "2026-12-31")).toEqual({ start: "2026-12-01", end: "2026-12-31" });
  });

  it("a week period closing on Sunday runs Monday to Sunday", () => {
    // 2026-12-11 is a Friday.
    expect(periodContaining(week, "2026-12-11")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(periodContaining(week, "2026-12-07")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    expect(periodContaining(week, "2026-12-13")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
  });

  it("a month period closing on the 25th runs from the 26th of the month before", () => {
    const rule = { kind: "month", closeDay: 25 } as const;
    expect(periodContaining(rule, "2026-12-11")).toEqual({ start: "2026-11-26", end: "2026-12-25" });
    expect(periodContaining(rule, "2026-12-25")).toEqual({ start: "2026-11-26", end: "2026-12-25" });
    expect(periodContaining(rule, "2026-12-26")).toEqual({ start: "2026-12-26", end: "2027-01-25" });
  });

  it("a month period can close on the last Friday", () => {
    // Last Fridays: 27 Nov 2026, 25 Dec 2026, 29 Jan 2027.
    const rule = { kind: "month", closeDay: "last_fri" } as const;
    expect(periodContaining(rule, "2026-12-11")).toEqual({ start: "2026-11-28", end: "2026-12-25" });
    expect(periodContaining(rule, "2026-12-26")).toEqual({ start: "2026-12-26", end: "2027-01-29" });
  });

  it("a week period can close on any weekday", () => {
    // Friday close: Saturday to Friday. 2026-12-11 is a Friday.
    expect(periodContaining({ kind: "week", closeDay: "fri" }, "2026-12-11")).toEqual({ start: "2026-12-05", end: "2026-12-11" });
    expect(periodContaining({ kind: "week", closeDay: "fri" }, "2026-12-12")).toEqual({ start: "2026-12-12", end: "2026-12-18" });
  });

  it("the next period starts the day after the last one ends", () => {
    expect(nextPeriod(month, { start: "2026-12-01", end: "2026-12-31" })).toEqual({ start: "2027-01-01", end: "2027-01-31" });
    expect(nextPeriod(week, { start: "2026-12-28", end: "2027-01-03" })).toEqual({ start: "2027-01-04", end: "2027-01-10" });
  });

  it("a changed rule applies from the next period, which ends on the first close day under the new rule", () => {
    // Calendar month closed; close day moved to the 25th: the next period runs 1 to 25 January.
    expect(nextPeriod({ kind: "month", closeDay: 25 }, { start: "2026-12-01", end: "2026-12-31" })).toEqual({ start: "2027-01-01", end: "2027-01-25" });
    // Monthly to weekly on Sunday: from the day after, to the first Sunday.
    expect(nextPeriod(week, { start: "2026-12-01", end: "2026-12-31" })).toEqual({ start: "2027-01-01", end: "2027-01-03" });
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
    // Work carried over into the period is proposed too, within the work left.
    expect(proposedTarget({ planned: 40, carriedOver: 30, allocated: 100, doneBefore: 20 })).toBe(70);
    expect(proposedTarget({ planned: 40, carriedOver: 50, allocated: 100, doneBefore: 20 })).toBe(80);
  });

  it("carries over work planned before the period and not done by its start", () => {
    // Planned before the start: plan by period end less plan in the period.
    expect(carriedOver({ allocated: 124, plan: 0, planCumulative: 124, doneBefore: 0 })).toBe(124);
    expect(carriedOver({ allocated: 124, plan: 0, planCumulative: 124, doneBefore: 50 })).toBe(74);
    expect(carriedOver({ allocated: 124, plan: 62, planCumulative: 124, doneBefore: 0 })).toBe(62);
    // Ahead of plan, or more done than allocated: nothing carried over.
    expect(carriedOver({ allocated: 124, plan: 62, planCumulative: 124, doneBefore: 100 })).toBe(0);
    expect(carriedOver({ allocated: 100, plan: 0, planCumulative: 124, doneBefore: 90 })).toBe(10);
  });

  it("reviews against the stored target, else the proposed one", () => {
    const f = { allocated: 124, plan: 20, planCumulative: 124, doneBefore: 4 };
    expect(effectiveTarget({ ...f, target: 30 })).toBe(30);
    expect(effectiveTarget({ ...f, target: 0 })).toBe(0);
    expect(effectiveTarget({ ...f, target: null })).toBe(120);
  });

  it("tells behind, on target, ahead, unplanned and nothing apart", () => {
    const f = { allocated: 124, plan: 100, planCumulative: 100, doneBefore: 0, target: 100 };
    expect(reviewStatus({ ...f, achieved: 50 }, 10)).toBe("behind");
    expect(reviewStatus({ ...f, achieved: 95 }, 10)).toBe("on_target");
    expect(reviewStatus({ ...f, achieved: 100 }, 10)).toBe("on_target");
    expect(reviewStatus({ ...f, achieved: 110 }, 10)).toBe("ahead");
    const none = { allocated: 124, plan: 0, planCumulative: 0, doneBefore: 0, target: null };
    expect(reviewStatus({ ...none, achieved: 62 }, 10)).toBe("unplanned");
    expect(reviewStatus({ ...none, achieved: 0 }, 10)).toBe("none");
    // Carried-over work without a stored target is behind when not done.
    expect(reviewStatus({ ...none, planCumulative: 124, achieved: 0 }, 10)).toBe("behind");
  });

  it("flags work behind target by more than the threshold share of the target", () => {
    expect(isBehind({ target: 100, achieved: 91 }, 10)).toBe(false);
    expect(isBehind({ target: 100, achieved: 90 }, 10)).toBe(false);
    expect(isBehind({ target: 100, achieved: 89.9 }, 10)).toBe(true);
    expect(isBehind({ target: 0, achieved: 0 }, 10)).toBe(false);
    expect(isBehind({ target: null, achieved: 0 }, 10)).toBe(false);
  });
});
