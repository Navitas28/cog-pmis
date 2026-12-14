import { resolveLabel } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { cardDates, healthCounts, healthNote, healthStep } from "./project-health";

const building = (key: string, form: "one" | "many" | "short" = "one") => resolveLabel(key, { vertical: "building" }, form);
const custom = (key: string, form: "one" | "many" | "short" = "one") =>
  resolveLabel(
    key,
    {
      project: {
        boq_item: { one: "Schedule line", many: "Schedule lines" },
        project: { one: "Job", many: "Jobs" },
        location: { one: "Area", many: "Areas" },
        baseline: { one: "Target plan", many: "Target plans" },
      },
    },
    form,
  );
const noValue = (healthReason: "no_priced_items" | "no_allocations" | "baseline_no_value", baselineName: string | null = "Baseline 1") =>
  ({ health: "no_value", healthReason, baselineName }) as const;

describe("project status on the portfolio", () => {
  it("names the first missing step of a project with no value yet, in the project's words", () => {
    expect(healthNote(noValue("no_priced_items"), building)).toBe("Add rates and quantities to the BOQ items. See project setup.");
    expect(healthNote(noValue("no_allocations"), building)).toBe("Assign BOQ items to locations. See project setup.");
    expect(healthNote(noValue("baseline_no_value"), building)).toBe("Save a new baseline: Baseline 1 has no value. See project setup.");
    expect(healthNote(noValue("no_priced_items"), custom)).toBe("Add rates and quantities to the schedule lines. See job setup.");
    expect(healthNote(noValue("no_allocations"), custom)).toBe("Assign schedule lines to areas. See job setup.");
    expect(healthNote(noValue("baseline_no_value", "Contract plan"), custom)).toBe("Save a new target plan: Contract plan has no value. See job setup.");
  });

  it("gives the step alone where the setup link is not offered", () => {
    expect(healthStep(noValue("no_allocations"), building)).toBe("Assign BOQ items to locations.");
  });

  it("needs no note for the other states", () => {
    for (const h of ["on_track", "delayed", "critical", "no_plan"] as const) expect(healthNote({ health: h, healthReason: null, baselineName: null }, building)).toBeNull();
  });

  it("counts projects by status, naming the states without a status only when a project is in them", () => {
    expect(healthCounts(["on_track", "delayed", "on_track"], building)).toEqual(["2 on track", "1 delayed", "0 critical"]);
    expect(healthCounts(["no_value"], building)).toEqual(["0 on track", "0 delayed", "0 critical", "1 no value yet"]);
    expect(healthCounts(["critical", "no_plan", "no_value", "no_plan"], building)).toEqual(["0 on track", "0 delayed", "1 critical", "1 no value yet", "2 no plan"]);
  });
});

describe("project card dates", () => {
  it("shows the project's own start and finish", () => {
    const p = { startDate: "2026-04-01", endDate: "2027-10-20", scheduleStart: "2026-05-01", scheduleFinish: "2027-09-30" };
    expect(cardDates(p)).toEqual({ start: { date: "2026-04-01", fromSchedule: false }, finish: { date: "2027-10-20", fromSchedule: false } });
  });

  it("falls back to the schedule's earliest planned start and latest planned finish, marked as such", () => {
    const p = { startDate: null, endDate: null, scheduleStart: "2027-01-04", scheduleFinish: "2027-03-11" };
    expect(cardDates(p)).toEqual({ start: { date: "2027-01-04", fromSchedule: true }, finish: { date: "2027-03-11", fromSchedule: true } });
    expect(cardDates({ ...p, startDate: "2026-12-01" }).start).toEqual({ date: "2026-12-01", fromSchedule: false });
  });

  it("has no date when neither the project nor its schedule has one", () => {
    expect(cardDates({ startDate: null, endDate: null, scheduleStart: null, scheduleFinish: null })).toEqual({
      start: { date: null, fromSchedule: false },
      finish: { date: null, fromSchedule: false },
    });
  });
});
