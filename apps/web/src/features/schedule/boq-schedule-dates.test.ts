import type { BoqScheduleRow } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { changedDates, dateProblems, groupedActivities, groupedDates, NO_PERIOD, rowDates, savedDates, type ItemDates, withDate } from "./boq-schedule-dates";

const row = (code: string, parent: string | null, depth: number, isSummary = false): BoqScheduleRow => ({ code, name: code, parent, depth, isSummary, assigned: false });
const rows = [row("1", null, 0, true), row("1.1", "1", 1), row("1.2", "1", 1, true), row("1.2.1", "1.2", 2), row("2", null, 0)];
const period = { start: "2027-01-01", finish: "2027-06-30" };
const none: ItemDates = new Map();

describe("dates of a schedule built from the BOQ", () => {
  it("gives every item the overall dates, and groups the span of their items", () => {
    expect(rowDates(rows, period, none)).toEqual(rows.map(() => period));
    const dates = withDate(rows, period, withDate(rows, period, none, 1, "start", "2027-02-01"), 3, "start", "2027-03-01");
    expect(rowDates(rows, period, dates).map((d) => d.start)).toEqual(["2027-02-01", "2027-02-01", "2027-03-01", "2027-03-01", "2027-01-01"]);
  });

  it("fills every item under a group, at any depth, and nothing else", () => {
    const dates = withDate(rows, period, none, 0, "finish", "2027-03-31");
    expect([...dates.keys()]).toEqual(["1.1", "1.2.1"]);
    expect(groupedDates(rows, dates)).toEqual([{ start: "2027-01-01", finish: "2027-03-31", codes: ["1.1", "1.2.1"] }]);
  });

  it("forgets an item put back on the overall dates, so it follows them again", () => {
    const changed = withDate(rows, period, none, 4, "start", "2027-02-01");
    expect(withDate(rows, period, changed, 4, "start", "2027-01-01").size).toBe(0);
  });

  it("names items with missing, reversed or outside dates", () => {
    let dates = withDate(rows, period, none, 1, "start", "");
    dates = withDate(rows, period, dates, 3, "start", "2027-07-15");
    dates = withDate(rows, period, dates, 4, "finish", "2027-08-01");
    expect([...dateProblems(rows, period, dates)].map(([c, p]) => [c, p])).toEqual([
      ["1.1", "Enter a start and an end date"],
      ["1.2.1", "The end date is before the start date"],
      ["2", "Outside the overall dates"],
    ]);
    expect(rowDates(rows, period, dates)[0]!.start).toBe("");
  });
});

describe("dates of a saved schedule", () => {
  const list = [
    { id: "g", wbs: "1", name: "Concrete", isSummary: true, plannedStart: "2027-01-01", plannedFinish: "2027-06-30" },
    { id: "a", wbs: "1.1", name: "Slab", isSummary: false, plannedStart: "2027-01-01", plannedFinish: "2027-06-30" },
    { id: "b", wbs: "1.2", name: "Columns", isSummary: false, plannedStart: "2027-02-01", plannedFinish: "2027-05-31" },
    { id: "c", wbs: "2", name: "Undated", isSummary: false, plannedStart: null, plannedFinish: null },
  ];
  const outline = list.map((a) => ({ code: a.wbs, name: a.name, parent: a.wbs.startsWith("1.") ? "1" : null, depth: a.wbs.startsWith("1.") ? 1 : 0, isSummary: a.isSummary }));
  const saved = savedDates(list);

  it("gives only what changed, grouped by the dates activities share", () => {
    expect(changedDates(list, saved, saved)).toEqual([]);
    const dates = withDate(outline, NO_PERIOD, withDate(outline, NO_PERIOD, saved, 0, "start", "2027-03-01"), 0, "finish", "2027-08-31");
    expect(rowDates(outline, NO_PERIOD, dates)[0]).toEqual({ start: "2027-03-01", finish: "2027-08-31" });
    expect(groupedActivities(changedDates(list, saved, dates))).toEqual([{ start: "2027-03-01", finish: "2027-08-31", activityIds: ["a", "b"] }]);
  });

  it("asks for both dates of an activity that had none", () => {
    const half = withDate(outline, NO_PERIOD, saved, 3, "start", "2027-03-01");
    expect(dateProblems(outline.slice(3), undefined, half).get("2")).toBe("Enter a start and an end date");
    const whole = withDate(outline, NO_PERIOD, half, 3, "finish", "2027-03-31");
    expect(dateProblems(outline.slice(3), undefined, whole).size).toBe(0);
    expect(changedDates(list, saved, whole).map((x) => x.activity.id)).toEqual(["c"]);
  });
});
